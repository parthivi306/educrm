import { CONSENT, COURSES, EVIDENCE, PERMISSION_CHANNELS, STAGES, type Budget, type Channel, type CloseReason, type CourseId, type Evidence, type Language, type Stage, type StepKind } from '../shared/domain.ts';
import { DAY, HOUR, MINUTE, isOpen, istAt, istParts, istStartOfDay, nextOpen } from '../shared/time.ts';
import { SYSTEM, type Ctx } from './context.ts';
import { saveContact } from './domain/intake.ts';
import { suggestFrom } from './domain/pipeline.ts';
import { hashPassword, newId } from './kit/crypto.ts';
import { randomBytes } from 'node:crypto';

/**
 * Made-up people, universities and fees for a test workspace. Every phone number
 * starts with 5, which no Indian mobile does, so none can belong to a person.
 */
const STAFF = [
  { id: 'priya', name: 'Priya Nair', role: 'counsellor', team: 'pg', languages: ['hi', 'en'], capacity: 12 },
  { id: 'neha', name: 'Neha Kapoor', role: 'lead', team: 'pg', languages: ['hi', 'en'], capacity: 10 },
  { id: 'arjun', name: 'Arjun Rao', role: 'manager', team: null, languages: ['en'], capacity: 0 },
  { id: 'rahul', name: 'Rahul Verma', role: 'it', team: null, languages: ['en'], capacity: 0 },
  { id: 'kabir', name: 'Kabir Mehta', role: 'counsellor', team: 'pg', languages: ['hi', 'en'], capacity: 10 },
  { id: 'sana', name: 'Sana Qureshi', role: 'counsellor', team: 'pg', languages: ['en'], capacity: 8 },
  { id: 'dev', name: 'Dev Malhotra', role: 'counsellor', team: 'ug', languages: ['hi', 'en'], capacity: 8 },
  { id: 'tara', name: 'Tara Joseph', role: 'counsellor', team: 'ug', languages: ['en'], capacity: 8 },
  { id: 'vikram', name: 'Vikram Sethi', role: 'lead', team: 'ug', languages: ['hi', 'en'], capacity: 10 },
] as const;

const UNIVERSITIES = [
  ['aravali', 'Aravali Online University', 'Jaipur'],
  ['sahyadri', 'Sahyadri Digital University', 'Pune'],
  ['vindhya', 'Vindhya Open Learning University', 'Bhopal'],
  ['coromandel', 'Coromandel University Online', 'Chennai'],
  ['kaveri', 'Kaveri Distance University', 'Mysuru'],
] as const;

/** course, university, fee, basis, exam, recognition, days since the record was checked */
const PROGRAMMES: Array<[string, string, number, string, string, 'listed' | 'not_checked', number | null]> = [
  ['mba', 'aravali', 98_000, 'Full programme, 4 instalments', 'Online, proctored', 'listed', 6],
  ['mba', 'sahyadri', 1_32_000, 'Full programme, 2 instalments', 'At a centre in 40 cities', 'listed', 12],
  ['mba', 'vindhya', 74_000, 'Full programme, paid upfront', 'At a centre in 12 cities', 'listed', 47],
  ['mba', 'coromandel', 1_18_000, 'Full programme, 4 instalments', 'Online, proctored', 'not_checked', null],
  ['mca', 'aravali', 1_05_000, 'Full programme, 4 instalments', 'Online, proctored', 'listed', 6],
  ['mca', 'coromandel', 1_12_000, 'Full programme, 4 instalments', 'Online, proctored', 'listed', 9],
  ['mcom', 'vindhya', 38_000, 'Full programme, 2 instalments', 'At a centre in 12 cities', 'listed', 15],
  ['mcom', 'kaveri', 42_000, 'Full programme, 2 instalments', 'At a centre in 18 cities', 'listed', 8],
  ['ma', 'kaveri', 34_000, 'Full programme, 2 instalments', 'At a centre in 18 cities', 'listed', 8],
  ['ma', 'vindhya', 31_000, 'Full programme, paid upfront', 'At a centre in 12 cities', 'listed', 15],
  ['bba', 'sahyadri', 1_08_000, 'Full programme, 6 instalments', 'Online, proctored', 'listed', 12],
  ['bba', 'aravali', 92_000, 'Full programme, 6 instalments', 'Online, proctored', 'listed', 6],
  ['bca', 'coromandel', 96_000, 'Full programme, 6 instalments', 'Online, proctored', 'listed', 9],
  ['bcom', 'kaveri', 54_000, 'Full programme, 3 instalments', 'At a centre in 18 cities', 'listed', 8],
  ['ba', 'vindhya', 41_000, 'Full programme, 3 instalments', 'At a centre in 12 cities', 'listed', 15],
];

const TITLES = { mba: 'Online MBA', mca: 'Online MCA', mcom: 'Online M.Com', ma: 'Online MA', bba: 'Online BBA', bca: 'Online BCA', bcom: 'Online B.Com', ba: 'Online BA' };

const WORDS = ['amber', 'cedar', 'copper', 'indigo', 'jasmine', 'lotus', 'marigold', 'monsoon', 'neem', 'saffron', 'silver', 'teak'];

export function seedDemo(ctx: Ctx): void {
  const real = ctx.real();
  // Judges may open this at 6 pm or on a Sunday. If the office is shut, only just open or
  // about to shut, the workspace starts at 11 am on a working day and says so on screen.
  const calm = isOpen(real - 45 * MINUTE) && isOpen(real + 2 * HOUR);
  const start = calm ? real : istAt(nextOpen(istStartOfDay(real) + 10 * HOUR), 0, 11 * 60) + (real % MINUTE);
  ctx.setMeta('clock_offset', String(Math.round((start - real) / MINUTE) * MINUTE));
  ctx.setMeta('expires_at', String(real + DAY));
  ctx.schedule('erase', 'workspace', real + DAY, { real: true });
  const pick = randomBytes(3);
  const password = `${WORDS[pick[0]! % 12]}-${WORDS[pick[1]! % 12]}-${100 + (pick[2]! % 900)}`;
  ctx.setMeta('demo_password', password);
  const hash = hashPassword(password);
  ctx.setMeta('demo_hash', hash);
  const now = ctx.now();
  const db = ctx.db;

  db.insert('teams', { id: 'pg', name: 'After graduation', level: 'After graduation' });
  db.insert('teams', { id: 'ug', name: 'After 12th', level: 'After 12th' });
  db.insert('offices', { id: 'gurugram', name: 'Gurugram' });
  db.insert('offices', { id: 'noida', name: 'Noida' });
  for (const [i, p] of STAFF.entries())
    db.insert('staff', { id: p.id, name: p.name, login: p.id, role: p.role, team_id: p.team, languages: JSON.stringify(p.languages), capacity: p.capacity, password_hash: hash, last_assigned_at: now - (i + 1) * HOUR, position: i });
  // Somebody new, so that a manager and a team lead have a decision to make.
  db.insert('staff', { id: 'isha', name: 'Isha Bansal', login: 'isha', role: 'counsellor', team_id: 'pg', languages: '["hi","en"]', capacity: 8, on_shift: 0, last_assigned_at: now, position: STAFF.length, status: 'waiting', asked: JSON.stringify({ why: 'new', by: 'rahul', at: now - 50 * MINUTE }) });
  db.insert('start_codes', { staff_id: 'isha', verifier: randomBytes(32).toString('hex'), issued_by: 'rahul', expires_at: real + DAY });
  for (const [id, name, city] of UNIVERSITIES) db.insert('universities', { id, name, city });
  for (const [course, uni, fee, basis, exam, recognition, checked] of PROGRAMMES)
    db.insert('programmes', { id: `${uni}-${course}`, university_id: uni, course, title: TITLES[course as keyof typeof TITLES], mode: 'Online', session: 'January 2027', fee, fee_basis: basis, exam, recognition, source: 'Illustrative record', checked_at: checked === null ? null : now - checked * DAY, checked_by: checked === null ? null : COURSES[course as CourseId].level === 'After 12th' ? 'vikram' : 'neha' });

  // ── Small helpers that write the past ──────────────────────────────────────
  /** `back` working days ago, at a set time. Nothing in this office ever happens on a Sunday. */
  const on = (back: number, hour: number, minute = 0): number => {
    let day = 0;
    for (let left = back; left > 0; ) if (istParts(istAt(now, --day, 720)).weekday !== 0) left--;
    return istAt(now, day, hour * 60 + minute);
  };
  /** Later today on the half hour, and before the office shuts. */
  const today = (ms: number) => Math.min(Math.ceil((now + ms) / (30 * MINUTE)) * 30 * MINUTE, istAt(now, 0, 17 * 60 + 30));
  let phones = 0;
  const SHARED = ['name', 'mobile', 'programme'];

  interface Past {
    at: number;
    kind: string;
    channel?: Channel;
    dir?: 'in' | 'out';
    by?: string;
    body?: string;
    data?: Record<string, unknown>;
  }
  const write = (studentId: string, e: Past): number => {
    db.insert('events', {
      student_id: studentId, at: e.at, kind: e.kind, channel: e.channel ?? null, direction: e.dir ?? null, actor_kind: e.by ? 'staff' : e.dir === 'in' ? 'guest' : 'system',
      actor_id: e.by ?? (e.dir === 'in' ? studentId : null), body: e.body ?? null, data: JSON.stringify(e.data ?? {}), for_student: 0,
    });
    return db.one<{ id: number }>('SELECT last_insert_rowid() AS id')!.id;
  };
  interface Person {
    name: string;
    language: Language;
    course: string;
    owner: string | null;
    team?: 'pg' | 'ug';
    stage: Stage;
    source: string;
    created: number;
    uni?: string;
    waiting?: number;
    closed?: { at: number; reason: CloseReason; reached: number };
    queue?: string;
    email?: string;
    past: Past[];
    step?: { kind: StepKind; note: string; due: number; missed?: number };
    outcome?: { budget: Budget; session: string; summary: string; at: number };
    apps?: Array<{ id: string; stage?: string; evidence?: string; share?: string; at: number }>;
  }
  let made = 0;
  const add = (p: Person): string => {
    const id = newId('st');
    const accepted = p.created + (1 + (made++ % 3)) * MINUTE;
    const last = p.past.at(-1)?.at ?? p.created;
    const reply = p.past.find((e) => e.by && (e.dir === 'out' || e.kind === 'visit'))?.at ?? null;
    db.insert('students', {
      id, name: p.name, language: p.language, course: p.course, university_pref: p.uni ?? null, stage: p.stage, owner_id: p.owner, team_id: p.team ?? 'pg', accepted_at: p.owner ? accepted : null, queue_reason: p.queue ?? null,
      source: p.source, created_at: p.created, last_event_at: last, last_in_at: p.waiting ?? null, waiting_since: p.waiting ?? null, first_reply_at: reply, reached: p.closed?.reached ?? Math.max(0, STAGES.indexOf(p.stage as (typeof STAGES)[number])),
      close_reason: p.closed?.reason ?? null, closed_at: p.closed?.at ?? null,
    });
    saveContact(ctx, id, 'phone', `+91${5_500_000_000 + ++phones * 7919}`);
    if (p.email) saveContact(ctx, id, 'email', p.email);
    for (const channel of PERMISSION_CHANNELS) db.insert('permissions', { student_id: id, channel, state: 'granted', version: 1, wording_version: CONSENT.version, source: 'enquiry_form', changed_at: p.created });
    write(id, { at: p.created, kind: p.source === 'walk_in' ? 'visit' : 'enquiry', channel: p.source === 'walk_in' ? 'visit' : 'chat', dir: 'in', data: { course: p.course, university: p.uni ?? null, language: p.language === 'hi' ? 'Hindi' : 'English', source: p.source } });
    if (p.owner) write(id, { at: p.created, kind: 'assign', data: { to: p.owner, toName: STAFF.find((s) => s.id === p.owner)!.name, summary: `${p.language === 'hi' ? 'Hindi' : 'English'} · most room when this arrived` } });
    if (p.owner && p.created > now - 8 * DAY) db.insert('offers', { id: newId('of'), student_id: id, staff_id: p.owner, state: 'accepted', summary: `${p.language === 'hi' ? 'Hindi' : 'English'} · most room when this arrived`, detail: '[]', created_at: p.created, expires_at: p.created + 5 * MINUTE, decided_at: accepted });
    for (const e of p.past) write(id, e);
    if (p.outcome) db.insert('outcomes', { id: newId('oc'), student_id: id, staff_id: p.owner!, course: p.course, budget: p.outcome.budget, session: p.outcome.session, summary: p.outcome.summary, created_at: p.outcome.at });
    if (p.step) db.insert('next_steps', { id: newId('ns'), student_id: id, owner_id: p.owner, kind: p.step.kind, note: p.step.note, due_at: p.step.due, missed: p.step.missed ?? 0, created_by: p.owner ?? 'system', created_at: p.created });
    for (const a of p.apps ?? []) db.insert('applications', { id: newId('ap'), student_id: id, programme_id: a.id, session: 'January 2027', stage: a.stage ?? 'shortlisted', evidence: a.evidence ?? null, share_state: a.share ?? 'not_asked', share_fields: JSON.stringify(a.share ? SHARED : []), share_version: a.share ? 2 : 0, share_changed_at: a.share ? a.at + 20 * MINUTE : null, created_at: a.at, updated_at: a.at });
    return id;
  };
  const sent = (at: number, by: string, channel: Channel, body: string, state = 'delivered'): Past => ({ at, kind: 'message', channel, dir: 'out', by, body, data: { state, transport: channel === 'chat' ? 'live' : 'simulated' } });
  const got = (at: number, channel: Channel, body: string): Past => ({ at, kind: 'message', channel, dir: 'in', body });
  const call = (at: number, by: string, kind: 'voice' | 'video' | 'phone', seconds: number): Past => ({ at, kind: 'call', channel: kind === 'video' ? 'video' : 'call', dir: 'out', by, data: { callKind: kind, transport: kind === 'phone' ? 'simulated' : 'live', state: seconds ? 'completed' : 'missed', connected: seconds ? 1 : 0, seconds } });
  const moved = (at: number, from: Stage, to: Stage, because: string): Past => ({ at, kind: 'stage', data: { from, to, because } });
  const chose = (at: number, by: string, id: string, to = 'shortlisted', evidence: string | null = null): Past => {
    const [uni, course] = id.split('-');
    return { at, kind: 'application', by, data: { university: UNIVERSITIES.find((u) => u[0] === uni)![1], title: TITLES[course as keyof typeof TITLES], to, evidence } };
  };

  // ── Aarav: every channel on one timeline ───────────────────────────────────
  const summary = 'Works in sales in Noida. Wants weekend classes and a fee he can pay in parts. His father will help decide.';
  const heroLast = now - 9 * MINUTE;
  const heroWords = 'Kal shaam 5 baje call karna, papa bhi honge. Fees instalment mein ho sakti hai kya?';
  const hero = add({
    name: 'Aarav Sharma', language: 'hi', course: 'mba', uni: 'Help me decide', owner: 'priya', stage: 'applying', source: 'website', created: on(5, 12, 10), waiting: heroLast, email: 'aarav.sample@example.com',
    past: [
      sent(on(5, 12, 14), 'priya', 'chat', 'Namaste Aarav, main Priya. Aap abhi job kar rahe hain ya full-time padhai?', 'seen'),
      got(on(5, 12, 16), 'chat', 'Job kar raha hoon, Noida mein. Weekend classes chahiye.'),
      moved(on(5, 12, 16), 'new', 'contacted', 'The student replied'),
      call(on(5, 15, 30), 'priya', 'phone', 372),
      { at: on(5, 15, 41), kind: 'outcome', by: 'priya', body: summary, data: { course: 'mba', budget: '75k_150k', session: 'January 2027' } },
      moved(on(5, 15, 41), 'contacted', 'counselled', 'Counselling outcome saved'),
      chose(on(4, 10, 20), 'priya', 'aravali-mba'),
      chose(on(4, 10, 21), 'priya', 'sahyadri-mba'),
      sent(on(4, 10, 26), 'priya', 'email', 'Dear Aarav, here are the two Online MBA options we discussed, with fees, exam mode and the date we last checked each record.'),
      got(on(4, 17, 48), 'email', 'Thank you. Papa ke saath discuss karke batata hoon.'),
      { at: on(3, 13, 5), kind: 'visit', channel: 'visit', dir: 'in', by: 'priya', body: 'Came with his father. Compared fees and exam centres for both universities.' },
      sent(on(2, 11, 30), 'priya', 'sms', 'Hello Aarav, please keep your marksheets and photo ID ready for Online MBA. Reply here if anything is missing. EduCRM'),
      call(on(2, 16, 0), 'priya', 'video', 664),
      chose(on(2, 16, 15), 'priya', 'aravali-mba', 'started', 'Seen on the university portal with the student'),
      moved(on(2, 16, 15), 'counselled', 'applying', 'Aravali Online University: Application started'),
      sent(on(1, 12, 40), 'priya', 'whatsapp', 'Hello Aarav, how is the Aravali form going? Any page where you are stuck?'),
    ],
    outcome: { budget: '75k_150k', session: 'January 2027', summary, at: on(5, 15, 41) },
    step: { kind: 'application', note: 'Finish the Aravali form together', due: today(4 * HOUR) },
    apps: [{ id: 'aravali-mba', stage: 'started', evidence: 'seen_portal', at: on(4, 10, 20) }, { id: 'sahyadri-mba', at: on(4, 10, 21) }],
  });
  suggestFrom(ctx, hero, write(hero, got(heroLast, 'whatsapp', heroWords)), heroWords);
  db.run('UPDATE students SET last_event_at = ? WHERE id = ?', heroLast, hero);
  ctx.setMeta('hero_student', hero);

  // ── The rest of Priya's day ────────────────────────────────────────────────
  add({ name: 'Meera Iyer', language: 'en', course: 'mca', owner: 'priya', stage: 'contacted', source: 'whatsapp', created: on(1, 14, 20), waiting: now - 22 * MINUTE, past: [sent(on(1, 14, 26), 'priya', 'whatsapp', 'Hello Meera, thanks for writing. Did you study maths in your degree? Some MCA programmes ask for it.'), got(now - 22 * MINUTE, 'whatsapp', 'Yes, in my BSc. Which one has online exams?'), moved(now - 22 * MINUTE, 'new', 'contacted', 'The student replied')] });
  add({ name: 'Rohan Das', language: 'hi', course: 'mba', owner: 'priya', stage: 'counselled', source: 'referral', created: on(8, 11, 0), past: [sent(on(8, 11, 9), 'priya', 'chat', 'Namaste Rohan, main Priya. Aapke liye kaunsa time call ke liye theek rahega?', 'seen'), got(on(8, 11, 30), 'chat', 'Shaam ko 5 ke baad'), call(on(7, 17, 5), 'priya', 'phone', 540), { at: on(7, 17, 16), kind: 'outcome', by: 'priya', body: 'Comparing with a private institute. Wants the approval status in writing.', data: { course: 'mba', budget: 'under_75k', session: 'January 2027' } }, moved(on(7, 17, 16), 'new', 'counselled', 'Counselling outcome saved'), call(on(1, 17, 0), 'priya', 'phone', 0)], outcome: { budget: 'under_75k', session: 'January 2027', summary: 'Comparing with a private institute. Wants the approval status in writing.', at: on(7, 17, 16) }, step: { kind: 'callback', note: 'Share the recognition record he asked for', due: on(1, 17, 30), missed: 1 } });
  add({ name: 'Fatima Sheikh', language: 'hi', course: 'mcom', owner: 'priya', stage: 'counselled', source: 'website', created: on(6, 15, 10), past: [sent(on(6, 15, 18), 'priya', 'chat', 'Namaste Fatima, M.Com ke liye aapki B.Com complete ho gayi hai?', 'seen'), got(on(6, 15, 25), 'chat', 'Haan, 2024 mein'), moved(on(6, 15, 25), 'new', 'contacted', 'The student replied'), { at: on(5, 16, 0), kind: 'outcome', by: 'priya', body: 'Prefers Kaveri because the exam centre is in her city.', data: { course: 'mcom', budget: 'under_75k', session: 'January 2027' } }, moved(on(5, 16, 0), 'contacted', 'counselled', 'Counselling outcome saved')], outcome: { budget: 'under_75k', session: 'January 2027', summary: 'Prefers Kaveri because the exam centre is in her city.', at: on(5, 16, 0) }, step: { kind: 'documents', note: 'Check the degree certificate', due: today(90 * MINUTE) }, apps: [{ id: 'kaveri-mcom', at: on(5, 16, 5) }] });
  add({ name: 'Karan Bedi', language: 'en', course: 'mba', owner: 'priya', stage: 'applying', source: 'website', created: on(11, 10, 40), past: [sent(on(11, 10, 52), 'priya', 'chat', 'Hello Karan, I can help you compare the two programmes you picked.', 'seen'), got(on(11, 11, 5), 'chat', 'Great, I am free now.'), call(on(11, 11, 10), 'priya', 'voice', 815), { at: on(11, 11, 26), kind: 'outcome', by: 'priya', body: 'Decided on Sahyadri for the exam centre in Pune.', data: { course: 'mba', budget: '75k_150k', session: 'January 2027' } }, moved(on(11, 11, 26), 'contacted', 'counselled', 'Counselling outcome saved'), chose(on(4, 12, 0), 'priya', 'sahyadri-mba'), { at: on(4, 12, 5), kind: 'share', by: 'priya', data: { university: 'Sahyadri Digital University', state: 'pending', fields: SHARED } }, { at: on(4, 12, 20), kind: 'share', data: { university: 'Sahyadri Digital University', state: 'agreed', fields: SHARED } }, chose(on(3, 12, 0), 'priya', 'sahyadri-mba', 'submitted', 'Seen on the university portal with the student'), moved(on(3, 12, 0), 'counselled', 'applying', 'Sahyadri Digital University: Submitted')], outcome: { budget: '75k_150k', session: 'January 2027', summary: 'Decided on Sahyadri for the exam centre in Pune.', at: on(11, 11, 26) }, step: { kind: 'application', note: 'Ask whether the university has replied', due: nextOpen(on(0, 11) + DAY) }, apps: [{ id: 'sahyadri-mba', stage: 'submitted', evidence: 'seen_portal', share: 'agreed', at: on(4, 12, 0) }] });
  add({ name: 'Ishita Roy', language: 'en', course: 'ma', owner: 'priya', stage: 'contacted', source: 'walk_in', created: on(2, 12, 30), past: [{ at: on(2, 12, 45), kind: 'visit', channel: 'visit', dir: 'in', by: 'priya', body: 'Asked about MA English. Will talk to her family first.' }, moved(on(2, 12, 45), 'new', 'contacted', 'The student visited the office')] });

  // ── The rest of the team ───────────────────────────────────────────────────
  const brief = (name: string, owner: string, language: Language, course: string, stage: Stage, back: number, extra: Partial<Person> & { then?: Past[] } = {}): string => {
    const met = on(back - 1, 15, 30);
    // Not every enquiry comes at the same hour, and not every answer is equally quick.
    const created = on(back, 10 + ((made * 3) % 7), (made * 17) % 55);
    const hello = created + (4 + ((made * 7) % 17)) * MINUTE;
    const answered = hello + 16 * MINUTE;
    const outcome = STAGES.indexOf(stage as (typeof STAGES)[number]) >= 2 ? { budget: '75k_150k' as Budget, session: 'January 2027', summary: 'Works full-time. Wants online exams and a fee that can be paid in parts.', at: met + 9 * MINUTE } : undefined;
    const app = extra.apps?.[0];
    const past = [
      sent(hello, owner, 'chat', 'Hello, thanks for your enquiry. When is a good time to talk?', 'seen'), got(answered, 'chat', 'Tomorrow afternoon works.'), moved(answered, 'new', 'contacted', 'The student replied'),
      ...(outcome ? [call(met, owner, 'phone', 260 + back * 31), { at: outcome.at, kind: 'outcome', by: owner, body: outcome.summary, data: { course, budget: outcome.budget, session: outcome.session } }, moved(outcome.at, 'contacted', 'counselled', 'Counselling outcome saved')] : []),
      ...(app ? [chose(outcome!.at + MINUTE, owner, app.id), chose(app.at, owner, app.id, app.stage, EVIDENCE[app.evidence as Evidence]), moved(app.at, 'counselled', 'applying', 'An application is under way')] : []),
      ...(app && stage === 'enrolled' ? [moved(app.at + MINUTE, 'applying', 'enrolled', 'Aravali Online University: Enrolled')] : []),
      ...(extra.then ?? []),
    ];
    return add({ name, owner, language, course, stage, source: 'website', created, team: 'pg', past, step: { kind: 'callback', note: 'Talk through the options', due: nextOpen(now + DAY + back * HOUR) }, ...(outcome ? { outcome } : {}), ...extra });
  };
  brief('Harpreet Gill', 'kabir', 'hi', 'mba', 'contacted', 3);
  brief('Sunita Pawar', 'kabir', 'hi', 'mcom', 'counselled', 6, { step: { kind: 'callback', note: 'Third attempt to reach her', due: on(1, 15, 0), missed: 3 }, then: [{ at: on(2, 15, 6), kind: 'step', by: 'kabir', data: { step: 'callback', state: 'missed', missed: 3, dueAt: on(1, 15, 0) } }] });
  brief('Imran Ansari', 'kabir', 'hi', 'mca', 'contacted', 2, { source: 'whatsapp', waiting: now - 41 * MINUTE, then: [got(now - 41 * MINUTE, 'whatsapp', 'MCA ke liye 12th mein maths zaroori hai kya?')] });
  brief('Pooja Reddy', 'kabir', 'en', 'mba', 'counselled', 9);
  brief('Deepak Yadav', 'kabir', 'hi', 'ma', 'contacted', 4);
  brief('Lakshmi Menon', 'kabir', 'en', 'mba', 'applying', 13, { apps: [{ id: 'coromandel-mba', stage: 'started', evidence: 'student_said', at: on(5, 12) }] });
  brief('George Mathew', 'sana', 'en', 'mca', 'contacted', 3);
  brief('Mitali Bose', 'sana', 'en', 'mba', 'counselled', 7);
  brief('Yash Chawla', 'sana', 'en', 'mcom', 'contacted', 2, { source: 'referral' });
  brief('Divya Krishnan', 'sana', 'en', 'mba', 'enrolled', 16, { apps: [{ id: 'aravali-mba', stage: 'enrolled', evidence: 'university_confirmed', at: on(2, 12) }], step: { kind: 'callback', note: 'Ask whether the login for classes has arrived', due: nextOpen(now + 2 * DAY) } });
  brief('Nikhil Suri', 'sana', 'en', 'mba', 'contacted', 5);
  brief('Ritu Saxena', 'sana', 'en', 'ma', 'contacted', 1);
  const lost = brief('Tenzin Dolma', 'kabir', 'hi', 'mba', 'new', 1, { past: [], source: 'website', waiting: now - 34 * MINUTE });
  db.run('UPDATE students SET owner_id = NULL, accepted_at = NULL, created_at = ?, last_event_at = ?, queue_reason = ? WHERE id = ?', now - 34 * MINUTE, now - 34 * MINUTE, 'Offered to two people and not accepted in time', lost);
  for (const [i, tried] of ['priya', 'kabir'].entries())
    db.insert('offers', { id: newId('of'), student_id: lost, staff_id: tried, state: 'expired', summary: 'Hindi · next in rotation', detail: '[]', created_at: now - (34 - i * 5) * MINUTE, expires_at: now - (29 - i * 5) * MINUTE, decided_at: now - (29 - i * 5) * MINUTE });
  db.run('DELETE FROM next_steps WHERE student_id = ?', lost);
  db.run(`UPDATE events SET at = ? WHERE student_id = ?`, now - 34 * MINUTE, lost);
  for (const [name, owner, language, course, stage, back] of [['Arnav Joshi', 'dev', 'hi', 'bba', 'contacted', 2], ['Simran Kaur', 'dev', 'hi', 'bca', 'counselled', 6], ['Mohit Rana', 'dev', 'hi', 'bcom', 'contacted', 4], ['Payal Shah', 'dev', 'en', 'bba', 'contacted', 1], ['Joel Fernandes', 'tara', 'en', 'bca', 'contacted', 3], ['Aisha Khan', 'tara', 'en', 'ba', 'counselled', 8], ['Rahul Pillai', 'tara', 'en', 'bcom', 'contacted', 5]] as const)
    brief(name, owner, language, course, stage, back, { team: 'ug' });

  // ── A month of finished enquiries, each with its own short history ─────────
  const WHY: Partial<Record<CloseReason, string>> = {
    other_provider: 'Has an offer from a college near home. Will compare the fees and tell us.',
    budget: 'Every programme is above what the family can pay this year.',
    postponed: 'Waiting for final-year results. Asked about the July session.',
    not_eligible: 'Marks are below what this university asks for.',
    classes_started: 'Compared two universities on fees and exam mode, and chose one.',
  };
  const first = ['Asha', 'Bilal', 'Chetan', 'Disha', 'Esha', 'Farhan', 'Gauri', 'Hemant', 'Indu', 'Jatin', 'Kriti', 'Lalit', 'Manav', 'Nandini', 'Omkar', 'Prerna'];
  const family = ['Arora', 'Bhatt', 'Chopra', 'Desai', 'Ghosh', 'Hegde', 'Jain', 'Kulkarni', 'Lobo', 'Mishra', 'Naidu'];
  const sources = ['website', 'website', 'whatsapp', 'website', 'referral', 'walk_in', 'call'];
  const ends: Array<[number, CloseReason | null]> = [[0, 'no_response'], [2, 'other_provider'], [2, 'budget'], [4, null], [1, 'no_response'], [2, 'postponed'], [3, 'not_eligible'], [2, 'other_provider'], [4, null], [1, 'other_provider']];
  for (let i = 0; i < 30; i++) {
    const [reached, reason] = ends[i % ends.length]!;
    // An admission takes weeks, so those began earliest.
    const back = reached === 4 ? 21 + (i % 3) : 6 + ((i * 5) % 17);
    const created = on(back, 10 + (i % 7), (i * 13) % 60);
    const closed = on(reached === 4 ? 1 + (i % 5) : back - 4, 11 + (i % 6), (i * 17) % 60);
    const owner = ['priya', 'kabir', 'sana', 'dev', 'tara'][i % 5]!;
    const course = ['mba', 'mca', 'mcom', 'bba', 'bcom'][i % 5]!;
    const app = ['aravali-mba', 'aravali-mca', 'kaveri-mcom', 'aravali-bba', 'kaveri-bcom'][i % 5]!;
    const hello = created + (3 + ((i * 7) % 24)) * MINUTE;
    const met = on(back - 1, 12, i);
    const outcome = reached >= 2 ? { budget: (reason === 'budget' ? 'under_75k' : '75k_150k') as Budget, session: 'January 2027', summary: WHY[reason ?? 'classes_started']!, at: met + 11 * MINUTE } : undefined;
    const applied = on(back - 2, 13, i);
    add({
      name: `${first[i % 16]} ${family[i % 11]}`, language: i % 3 ? 'hi' : 'en', course, stage: 'closed', owner, team: i % 5 > 2 ? 'ug' : 'pg', source: sources[i % 7]!, created, closed: { at: closed, reason: reason ?? 'classes_started', reached },
      past: [
        sent(hello, owner, 'chat', 'Hello, thanks for your enquiry. When is a good time to talk?', reached ? 'seen' : 'delivered'),
        ...(reached ? [got(hello + 7 * MINUTE, 'chat', 'Tomorrow around noon, please.')] : [call(met, owner, 'phone', 0), call(on(back - 3, 16, i), owner, 'phone', 0)]),
        ...(outcome ? [call(met, owner, 'phone', 300 + i * 17), { at: outcome.at, kind: 'outcome', by: owner, body: outcome.summary, data: { course, budget: outcome.budget, session: outcome.session } }] : []),
        ...(reached >= 3 ? [chose(applied, owner, app, 'started', EVIDENCE.seen_portal)] : []),
        ...(reached === 4 ? [chose(closed - HOUR, owner, app, 'classes', EVIDENCE.student_said)] : []),
        { at: closed, kind: 'stage', by: owner, data: { from: STAGES[reached], to: 'closed', reason: reason ?? 'classes_started', stopped: 0 } },
      ],
      ...(outcome ? { outcome } : {}),
      ...(reached >= 3 ? { apps: [{ id: app, stage: reached === 4 ? 'classes' : 'started', evidence: reached === 4 ? 'student_said' : 'seen_portal', at: applied }] } : {}),
    });
  }
  ctx.audit(SYSTEM, 'workspace.open', 'done', { detail: { kind: 'demo', sampleData: true } });
}
