import { DEFAULT_CHECK, type ApplicationStage, type CourseId } from '../../shared/domain.ts';
import type { Ctx, StaffActor } from '../context.ts';
import { newId } from '../kit/crypto.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
import { OPEN, addEvent, touchStudent, type StudentRow } from './students.ts';

/** "listed" and "not_listed" both mean that somebody looked it up, on the day in `checked_at`. */
export type Recognition = 'listed' | 'not_checked' | 'not_listed';
interface ProgrammeRow {
  id: string; university_id: string; course: CourseId; title: string; mode: string; session: string; fee: number; fee_basis: string; exam: string;
  recognition: Recognition; source: string; checked_at: number | null; checked_by: string | null; closed_at: number | null; version: number;
}

/** What a counsellor may offer. Closed programmes stay on the applications that already have them. */
export function programmesFor(ctx: Ctx, course: string | null) {
  return ctx.db.all<Omit<ProgrammeRow, 'university_id' | 'checked_by' | 'closed_at' | 'version'> & { university: string; city: string }>(
    `SELECT p.id, p.course, p.title, p.mode, p.session, p.fee, p.fee_basis, p.exam, p.recognition, p.source, p.checked_at, u.name AS university, u.city FROM programmes p JOIN universities u ON u.id = p.university_id
     WHERE p.closed_at IS NULL AND (? = '' OR p.course = ?) ORDER BY p.fee`, course ?? '', course ?? '');
}

/** Open students who are applying to a programme right now. */
const DONE: ApplicationStage[] = ['classes', 'dropped'];
const APPLYING = `FROM students s JOIN applications a ON a.student_id = s.id WHERE s.team_id IN (SELECT id FROM teams) AND s.${OPEN} AND s.merged_into IS NULL AND a.stage NOT IN (${DONE.map((s) => `'${s}'`).join(',')})`;

export function programmeList(ctx: Ctx) {
  const applying = new Map(ctx.db.all<{ id: string; n: number }>(`SELECT a.programme_id AS id, COUNT(*) AS n ${APPLYING} GROUP BY a.programme_id`).map((r) => [r.id, r.n]));
  const people = new Map(ctx.db.all<{ id: string; name: string }>('SELECT id, name FROM staff').map((p) => [p.id, p.name]));
  return {
    now: ctx.now(),
    universities: ctx.db.all<{ id: string; name: string; city: string }>('SELECT id, name, city FROM universities ORDER BY name'),
    programmes: ctx.db.all<ProgrammeRow>('SELECT * FROM programmes ORDER BY course, title, fee').map((p) => ({
      id: p.id, universityId: p.university_id, course: p.course, title: p.title, session: p.session, fee: p.fee, instalments: instalmentsIn(p.fee_basis), exam: p.exam,
      recognition: p.recognition, source: p.source, checkedAt: p.checked_at, checkedBy: people.get(p.checked_by ?? '') ?? null, closed: p.closed_at !== null, version: p.version, applying: applying.get(p.id) ?? 0,
    })),
  };
}

const feeBasis = (instalments: number) => `Full programme, ${instalments === 1 ? 'paid upfront' : `${instalments} instalments`}`;
const instalmentsIn = (basis: string) => Number(/(\d+) instalments/.exec(basis)?.[1] ?? 1);

export interface ProgrammeInput {
  /** Null together with a name and city adds a university. */
  universityId: string | null;
  university: string;
  city: string;
  course: CourseId;
  title: string;
  session: string;
  fee: number;
  instalments: number;
  exam: string;
  /** "keep" leaves the last check and its date alone. The others were looked up just now. */
  approval: 'keep' | 'listed' | 'not_listed';
  source: string;
}

function university(ctx: Ctx, input: Pick<ProgrammeInput, 'universityId' | 'university' | 'city'>): string {
  if (input.universityId) {
    if (!ctx.db.one('SELECT 1 AS y FROM universities WHERE id = ?', input.universityId)) throw badRequest('Choose a university.', 'university');
    return input.universityId;
  }
  const [name, city] = [input.university, input.city];
  if (name.length < 3) throw badRequest('Enter the name of the university.', 'university');
  if (!city) throw badRequest('Enter the city of the university.', 'city');
  const known = ctx.db.one<{ id: string }>('SELECT id FROM universities WHERE name = ? COLLATE NOCASE', name);
  if (known) return known.id;
  const id = newId('un');
  ctx.db.insert('universities', { id, name, city });
  return id;
}

function columns(ctx: Ctx, input: ProgrammeInput, id: string | null) {
  if (input.course === 'unsure') throw badRequest('Choose a course.', 'course');
  const uni = university(ctx, input);
  if (ctx.db.one('SELECT 1 AS y FROM programmes WHERE university_id = ? AND course = ? AND title = ? COLLATE NOCASE AND session = ? COLLATE NOCASE AND id IS NOT ?', uni, input.course, input.title, input.session, id))
    throw conflict('This programme is already in the list for that session.', 'exists');
  return { university_id: uni, course: input.course, title: input.title, session: input.session, fee: input.fee, fee_basis: feeBasis(input.instalments), exam: input.exam };
}
const looked = (ctx: Ctx, actor: StaffActor, input: ProgrammeInput) => ({ recognition: input.approval as Recognition, source: input.source || DEFAULT_CHECK, checked_at: ctx.now(), checked_by: actor.id });

export function addProgramme(ctx: Ctx, actor: StaffActor, input: ProgrammeInput): string {
  const id = newId('pr');
  const row = columns(ctx, input, null);
  ctx.db.insert('programmes', { id, mode: 'Online', ...row, ...(input.approval === 'keep' ? { recognition: 'not_checked', source: '' } : looked(ctx, actor, input)), closed_at: input.approval === 'not_listed' ? ctx.now() : null });
  ctx.audit(actor, 'programme.add', 'done', { target: id });
  ctx.touch('programmes');
  return id;
}

const read = (ctx: Ctx, id: string): ProgrammeRow => {
  const row = ctx.db.one<ProgrammeRow>('SELECT * FROM programmes WHERE id = ?', id);
  if (!row) throw badRequest('That programme is not in the list.', 'programme');
  return row;
};

/**
 * A new fee or a lost approval matters most to the students already applying there.
 * Each of them gets a line on the timeline, so nobody goes on quoting the old one.
 */
export function saveProgramme(ctx: Ctx, actor: StaffActor, id: string, version: number, input: ProgrammeInput): { told: number } {
  const old = read(ctx, id);
  if (old.version !== version) throw conflict('Someone changed this programme a moment ago. Close this and look again.', 'changed');
  const row = columns(ctx, input, id);
  const check = input.approval === 'keep' ? {} : looked(ctx, actor, input);
  const next: ProgrammeRow = { ...old, ...row, ...check, closed_at: input.approval === 'not_listed' ? (old.closed_at ?? ctx.now()) : old.closed_at };
  const changed = (Object.keys(row) as Array<keyof typeof row>).filter((k) => row[k] !== old[k]);
  if (!changed.length && input.approval === 'keep') return { told: 0 };
  ctx.db.run(
    'UPDATE programmes SET university_id = ?, course = ?, title = ?, session = ?, fee = ?, fee_basis = ?, exam = ?, recognition = ?, source = ?, checked_at = ?, checked_by = ?, closed_at = ?, version = version + 1 WHERE id = ?',
    next.university_id, next.course, next.title, next.session, next.fee, next.fee_basis, next.exam, next.recognition, next.source, next.checked_at, next.checked_by, next.closed_at, id);
  ctx.audit(actor, 'programme.change', 'done', { target: id, detail: { fields: changed, approval: input.approval === 'keep' ? null : input.approval, ...(old.fee !== next.fee ? { fee: [old.fee, next.fee] } : {}) } });
  const lost = input.approval === 'not_listed' && old.recognition !== 'not_listed';
  const news = { ...(old.fee !== next.fee ? { fee: [old.fee, next.fee] } : {}), ...(lost ? { lost: true } : {}) };
  ctx.touch('programmes');
  return { told: Object.keys(news).length ? tell(ctx, actor, id, news) : 0 };
}

function tell(ctx: Ctx, actor: StaffActor, id: string, news: Record<string, unknown>): number {
  const about = ctx.db.one<{ title: string; university: string }>('SELECT p.title, u.name AS university FROM programmes p JOIN universities u ON u.id = p.university_id WHERE p.id = ?', id)!;
  const students = ctx.db.all<StudentRow>(`SELECT DISTINCT s.* ${APPLYING} AND a.programme_id = ?`, id);
  for (const s of students) {
    addEvent(ctx, s.id, { kind: 'programme', actor, data: { ...about, ...news } });
    touchStudent(ctx, s);
  }
  return students.length;
}

/** Closing keeps every application that already has it. It only can't be offered to anyone new. */
export function openProgramme(ctx: Ctx, actor: StaffActor, id: string, open: boolean): void {
  const p = read(ctx, id);
  if (open === (p.closed_at === null)) return;
  if (open && p.recognition === 'not_listed') throw conflict('This programme was not on the approval list. Check it again before you offer it.', 'not_listed');
  ctx.db.run('UPDATE programmes SET closed_at = ?, version = version + 1 WHERE id = ?', open ? null : ctx.now(), id);
  ctx.audit(actor, open ? 'programme.reopen' : 'programme.close', 'done', { target: id });
  ctx.touch('programmes');
}

export function renameUniversity(ctx: Ctx, actor: StaffActor, id: string, input: { name: string; city: string }): void {
  if (!ctx.db.one('SELECT 1 AS y FROM universities WHERE id = ?', id)) throw badRequest('Choose a university.', 'university');
  if (ctx.db.one('SELECT 1 AS y FROM universities WHERE name = ? COLLATE NOCASE AND id <> ?', input.name, id)) throw conflict('Another university already has this name.', 'exists');
  ctx.db.run('UPDATE universities SET name = ?, city = ? WHERE id = ?', input.name, input.city, id);
  ctx.audit(actor, 'programme.university', 'done', { target: id });
  ctx.touch('programmes');
}
