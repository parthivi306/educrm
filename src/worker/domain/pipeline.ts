import { hideContacts } from '../../shared/contacts.ts';
import { COURSES, LANGUAGES, type Budget, type CloseReason, type Language, type StepKind } from '../../shared/domain.ts';
import { readPromise } from '../../shared/promise.ts';
import { DAY, clockTime, dayName } from '../../shared/time.ts';
import type { Actor, Ctx, StaffActor } from '../context.ts';
import { newId } from '../kit/crypto.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
import { acceptOffer, allocateAfresh, serveQueue } from './allocate.ts';
import { addEvent, restage, setPermission, studentById, touchStudent, type StudentRow } from './students.ts';

/** Staff text with a phone number, email or payment ID is refused before it is stored anywhere. */
export function cleanText(ctx: Ctx, actor: StaffActor, text: string, max = 2000): string {
  const value = text.replace(/\r\n/g, '\n').trim();
  if (!value) throw badRequest('Write something first.', 'empty');
  if (value.length > max) throw badRequest(`Keep this under ${max} characters.`, 'too_long');
  if (hideContacts(value).hidden.length) {
    const refusal = badRequest('Not saved. This text contains a phone number, email or payment ID. Remove it and try again.', 'contact_in_text');
    refusal.extra['alert'] = 'contact_typed';
    throw refusal;
  }
  void ctx;
  void actor;
  return value;
}

/** Any real work on a new student counts as accepting them. */
export function ensureAccepted(ctx: Ctx, actor: StaffActor, student: StudentRow): void {
  if (student.accepted_at || student.owner_id !== actor.id) return;
  if (!acceptOffer(ctx, student.id, actor.id)) throw conflict('This student has just moved to someone else.', 'moved');
  addEvent(ctx, student.id, { kind: 'assign', actor, data: { accepted: true } });
  touchStudent(ctx, student);
}

export function requireVersion(student: { version: number }, version: number): void {
  if (student.version !== version) throw conflict('Someone changed this record while you were typing. Your text is still here. Check the latest details, then save again.', 'changed');
}

// ── Correcting what is known about the student ───────────────────────────────

export interface DetailsInput {
  version: number;
  name: string;
  language: Language;
  course: string;
  ledBy: 'self' | 'guardian' | 'unknown';
}
const LED_BY = { self: 'the student, 18 or older', guardian: 'a parent or guardian', unknown: 'not asked yet' };

/** Contact details are not here on purpose. Only the student can change those. */
export function saveDetails(ctx: Ctx, actor: StaffActor, student: StudentRow, input: DetailsInput): void {
  requireVersion(student, input.version);
  const name = cleanText(ctx, actor, input.name, 80).replace(/\s+/g, ' ');
  if (name.length < 2) throw badRequest('Enter a name.', 'name');
  const course = (id: string) => COURSES[id as keyof typeof COURSES]?.label ?? id;
  const changes = [
    { field: 'name', from: student.name, to: name },
    { field: 'language', from: LANGUAGES[student.language], to: LANGUAGES[input.language] },
    { field: 'course', from: course(student.course), to: course(input.course) },
    { field: 'who enquired', from: LED_BY[student.led_by], to: LED_BY[input.ledBy] },
  ].filter((c) => c.from !== c.to);
  if (!changes.length) return;
  ensureAccepted(ctx, actor, student);
  ctx.db.run('UPDATE students SET name = ?, language = ?, course = ?, led_by = ?, version = version + 1 WHERE id = ?', name, input.language, input.course, input.ledBy, student.id);
  addEvent(ctx, student.id, { kind: 'details', actor, data: { changes } });
  // Which fields, not what they said. The log is read by people who may not see names.
  ctx.audit(actor, 'student.details', 'done', { target: student.id, detail: { fields: changes.map((c) => c.field) } });
  touchStudent(ctx, student);
}

// ── Next steps ────────────────────────────────────────────────────────────────

export interface StepInput {
  kind: StepKind;
  note: string;
  dueAt: number;
}

export function addStep(ctx: Ctx, actor: Actor, student: StudentRow, input: StepInput & { replaces?: string | undefined }): string {
  const now = ctx.now();
  const open = ctx.db.one<{ id: string; kind: StepKind; note: string; due_at: number }>(`SELECT id, kind, note, due_at FROM next_steps WHERE student_id = ? AND state = 'open'`, student.id);
  // The screen named the commitment that gives way. If that has changed meanwhile, somebody has to look again.
  if (input.replaces && open?.id !== input.replaces) throw conflict('The next step has just changed. Look at it again before you replace it.', 'step_changed');
  if (input.dueAt < now - 60_000) throw badRequest('Choose a time that has not passed.', 'past');
  if (input.dueAt > now + 400 * DAY) throw badRequest('Choose a date within the next year.', 'too_far');
  // One open commitment per student keeps "what happens next" unambiguous.
  ctx.db.run(`UPDATE next_steps SET state = 'replaced', closed_at = ? WHERE student_id = ? AND state = 'open'`, now, student.id);
  const id = newId('ns');
  ctx.db.insert('next_steps', { id, student_id: student.id, owner_id: student.owner_id, kind: input.kind, note: input.note, due_at: input.dueAt, created_by: actor.id ?? 'system', created_at: now });
  addEvent(ctx, student.id, { kind: 'step', actor, body: input.note, data: { stepId: id, step: input.kind, dueAt: input.dueAt, state: 'open', ...(open ? { was: { step: open.kind, dueAt: open.due_at, note: open.note } } : {}) } });
  touchStudent(ctx, student);
  return id;
}

export function settleStep(ctx: Ctx, actor: StaffActor, student: StudentRow, stepId: string, result: 'done' | 'missed' | 'cancelled', movedTo: number | null): void {
  const now = ctx.now();
  const step = ctx.db.one<{ id: string; kind: StepKind; note: string; missed: number }>(`SELECT id, kind, note, missed FROM next_steps WHERE id = ? AND student_id = ? AND state = 'open'`, stepId, student.id);
  if (!step) throw conflict('This next step was already settled.', 'already_done');
  if (result === 'missed') {
    if (!movedTo) throw badRequest('Choose when to try again.', 'time');
    if (movedTo < now - 60_000) throw badRequest('Choose a time that has not passed.', 'past');
    ctx.db.run('UPDATE next_steps SET due_at = ?, missed = missed + 1 WHERE id = ?', movedTo, step.id);
    addEvent(ctx, student.id, { kind: 'step', actor, body: step.note, data: { stepId: step.id, step: step.kind, dueAt: movedTo, state: 'missed', missed: step.missed + 1 } });
  } else {
    ctx.db.run('UPDATE next_steps SET state = ?, closed_at = ? WHERE id = ?', result, now, step.id);
    addEvent(ctx, student.id, { kind: 'step', actor, body: step.note, data: { stepId: step.id, step: step.kind, state: result } });
  }
  touchStudent(ctx, student);
}

// ── Counselling outcome. Saved together with the next step ───────────────────

export interface OutcomeInput {
  version: number;
  course: string;
  budget: Budget;
  session: string;
  summary: string;
  next: StepInput;
}
export function saveOutcome(ctx: Ctx, actor: StaffActor, student: StudentRow, input: OutcomeInput): void {
  requireVersion(student, input.version);
  if (!ctx.db.one(`SELECT 1 AS y FROM events WHERE student_id = ? AND ((kind = 'message' AND direction = 'in') OR kind = 'visit' OR (kind = 'call' AND json_extract(data, '$.connected') = 1)) LIMIT 1`, student.id))
    throw badRequest('Speak with the student first. An outcome needs a reply, a connected call or a visit on the timeline.', 'no_contact');
  ensureAccepted(ctx, actor, student);
  ctx.db.insert('outcomes', { id: newId('oc'), student_id: student.id, staff_id: actor.id, course: input.course, budget: input.budget, session: input.session, summary: input.summary, created_at: ctx.now() });
  ctx.db.run('UPDATE students SET course = ?, version = version + 1 WHERE id = ?', input.course, student.id);
  addEvent(ctx, student.id, { kind: 'outcome', actor, body: input.summary, data: { course: input.course, budget: input.budget, session: input.session } });
  addStep(ctx, actor, student, input.next);
  restage(ctx, student.id, 'Counselling outcome saved');
  ctx.audit(actor, 'student.outcome', 'done', { target: student.id });
}

// ── Closing and reopening ─────────────────────────────────────────────────────

export function closeStudent(ctx: Ctx, actor: StaffActor, student: StudentRow, version: number, reason: CloseReason): void {
  requireVersion(student, version);
  if (student.stage === 'closed') throw conflict('This student is already closed.', 'already_done');
  const now = ctx.now();
  ctx.db.run(`UPDATE next_steps SET state = 'cancelled', closed_at = ? WHERE student_id = ? AND state = 'open'`, now, student.id);
  const stopped = ctx.db.run(`UPDATE actions SET state = 'cancelled', reason = 'Student closed', settled_at = ? WHERE student_id = ? AND state IN ('queued','held')`, now, student.id);
  ctx.db.run(`UPDATE offers SET state = 'released', decided_at = ? WHERE student_id = ? AND state = 'offered'`, now, student.id);
  ctx.unschedule('offer_expiry', student.id);
  ctx.db.run(`UPDATE students SET stage = 'closed', close_reason = ?, closed_at = ?, waiting_since = NULL, version = version + 1 WHERE id = ?`, reason, now, student.id);
  addEvent(ctx, student.id, { kind: 'stage', actor, data: { from: student.stage, to: 'closed', reason, stopped } });
  ctx.audit(actor, 'student.close', 'done', { target: student.id, reason, detail: { scheduledMessagesStopped: stopped } });
  touchStudent(ctx, student);
  serveQueue(ctx, student.team_id);
}

export function reopenStudent(ctx: Ctx, actor: Actor, student: StudentRow, why: string): void {
  if (student.stage !== 'closed') throw conflict('This student is already open.', 'already_done');
  // Permissions stay exactly as the student left them.
  ctx.db.run(`UPDATE students SET stage = 'new', close_reason = NULL, closed_at = NULL, accepted_at = IFNULL(accepted_at, ?), version = version + 1 WHERE id = ?`, ctx.now(), student.id);
  addEvent(ctx, student.id, { kind: 'stage', actor, data: { from: 'closed', to: 'new', because: why } });
  restage(ctx, student.id, why);
  // The reason stays on the timeline. The log can't be changed, so it never holds words somebody typed about a student.
  ctx.audit(actor, 'student.reopen', 'done', { target: student.id });
  touchStudent(ctx, student);
  // Whoever helped them before may have left since.
  if (ctx.db.one<{ status: string }>('SELECT status FROM staff WHERE id = ?', student.owner_id)?.status !== 'active') {
    ctx.db.run('UPDATE students SET owner_id = NULL WHERE id = ?', student.id);
    allocateAfresh(ctx, student.id);
  }
}

// ── "Catch the promise" ───────────────────────────────────────────────────────

/** Reads the safe text only. The result is a suggestion a person has to accept. */
export function suggestFrom(ctx: Ctx, studentId: string, eventId: number, safeText: string): void {
  const found = readPromise(safeText, ctx.now());
  if (!found) return;
  ctx.db.run(`UPDATE suggestions SET state = 'replaced' WHERE student_id = ? AND state = 'open'`, studentId);
  ctx.db.insert('suggestions', { id: newId('sg'), student_id: studentId, event_id: eventId, data: JSON.stringify(found), created_at: ctx.now() });
}

export function settleSuggestion(ctx: Ctx, actor: StaffActor, student: StudentRow, id: string, decision: { accept: boolean; at?: number | undefined; note?: string | undefined; replaces?: string | undefined }): void {
  const row = ctx.db.one<{ data: string }>(`SELECT data FROM suggestions WHERE id = ? AND student_id = ? AND state = 'open'`, id, student.id);
  if (!row) throw conflict('This suggestion was already handled.', 'already_done');
  ctx.db.run('UPDATE suggestions SET state = ?, decided_by = ?, decided_at = ? WHERE id = ?', decision.accept ? 'added' : 'dismissed', actor.id, ctx.now(), id);
  if (decision.accept) {
    const data = JSON.parse(row.data) as { kind: 'callback' | 'no_calls'; at?: number | null; withWhom?: string | null; phrase: string };
    if (data.kind === 'no_calls') setPermission(ctx, actor, student, 'call', false, 'student_message', 0);
    else {
      const at = decision.at ?? data.at;
      if (!at) throw badRequest('Choose a time first.', 'time');
      ensureAccepted(ctx, actor, student);
      // One click must not push out something that was already promised.
      if (!decision.replaces && ctx.db.one(`SELECT 1 AS y FROM next_steps WHERE student_id = ? AND state = 'open'`, student.id)) throw conflict('A next step is planned already. Confirm that this one replaces it.', 'step_planned');
      addStep(ctx, actor, student, { kind: 'callback', note: decision.note ?? (data.withWhom ? `With ${data.withWhom}` : ''), dueAt: at, replaces: decision.replaces });
    }
  }
  ctx.audit(actor, 'suggestion.settle', 'done', { target: student.id, detail: { accepted: decision.accept } });
  touchStudent(ctx, student);
}

export const whenText = (ctx: Ctx, at: number) => `${dayName(at, ctx.now())} at ${clockTime(at)}`;

/** Words that mean "stop" on their own. Anything longer is left for a person to read. */
export function isStopWord(text: string): boolean {
  return /^\s*(stop|unsubscribe|opt ?out|band karo|mat bhejo|message mat karo|रोकें|बंद करो|मत भेजो)[.!]*\s*$/i.test(text);
}

export function studentLanguage(ctx: Ctx, id: string): Language {
  return studentById(ctx, id)?.language ?? 'en';
}
