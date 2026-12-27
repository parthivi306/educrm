import { z } from 'zod';
import { APPLICATION_STAGES, BUDGETS, CLOSE_REASONS, COURSES, EVIDENCE, LANGUAGES, PERMISSION_CHANNELS, SHARE_FIELDS, STEP_KINDS, TEMPLATES } from '../../shared/domain.ts';
import { ROLE_LABEL, type Action } from '../../shared/policy.ts';
import { HOUR, MINUTE } from '../../shared/time.ts';
import { endSessions, idleLimit } from '../access/gate.ts';
import type { Incoming } from '../access/proof.ts';
import { issueSignInCode } from '../access/signin.ts';
import type { Ctx, StaffActor } from '../context.ts';
import { acceptOffer, teamForCourse } from '../domain/allocate.ts';
import { addApplication, askToShare, moveApplication, shareApplication } from '../domain/applications.ts';
import { businessView } from '../domain/business.ts';
import { resolveSameNumber } from '../domain/join.ts';
import { closeForm, connectForm } from '../domain/forms.ts';
import { addPerson, answerPerson, changePerson, newStartCode, openedToday, peopleView, reopenPerson, setBrowserPeople, stopPerson } from '../domain/people.ts';
import { addStep, cleanText, closeStudent, ensureAccepted, reopenStudent, saveDetails, saveOutcome, settleStep, settleSuggestion } from '../domain/pipeline.ts';
import { addProgramme, openProgramme, programmeList, programmesFor, renameUniversity, saveProgramme } from '../domain/programmes.ts';
import { listStudents, pipelineFor, readStudent, todayFor } from '../domain/record.ts';
import { accessView, actionEvidence, addNetwork, alertList, approveDevice, auditList, endStaffSessions, recentStops, removeNetwork, resolveAlert, revokeDevice, verifyLog } from '../domain/security.ts';
import { addEvent, firstName, restage, studentById, studentFor, touchStudent } from '../domain/students.ts';
import { coverStudents, newEnquiries, passToTeam, reassign, setShift, shareOut, teamFloor } from '../domain/team.ts';
import { callById, endCall, icePlan, reportConnected, setOffer, startCall, type CallRow } from '../gateway/calls.ts';
import { cancelAction, queueMessage, receiveFromStudent, releaseAction, sendPrivateLink } from '../gateway/gateway.ts';
import { callRoute, channelStatus, phoneStatus } from '../gateway/providers.ts';
import { Refusal, badRequest, conflict } from '../kit/refusal.ts';
import { isLocal } from '../kit/host.ts';

export interface Call<B = unknown> {
  id: string;
  /** Second id in the path, for a message, step or application of that student. */
  other: string;
  query: URLSearchParams;
  body: B;
  incoming: Incoming;
}
export interface StaffRoute {
  method: 'GET' | 'POST';
  path: string;
  /** Checked against the policy table before anything else happens. */
  action: Action;
  body: z.ZodType | null;
  run: (ctx: Ctx, actor: StaffActor, call: Call) => unknown;
  /** For work that must wait on another service. Runs after the checks have been saved. */
  slow?: (ctx: Ctx, actor: StaffActor, call: Call) => Promise<unknown>;
}

export const STAFF_ROUTES: StaffRoute[] = [];
function get(path: string, action: Action, run: StaffRoute['run']): void {
  STAFF_ROUTES.push({ method: 'GET', path, action, body: null, run });
}
function post<S extends z.ZodType>(path: string, action: Action, body: S, run: (ctx: Ctx, actor: StaffActor, call: Call<z.infer<S>>) => unknown): void {
  STAFF_ROUTES.push({ method: 'POST', path, action, body, run: run as StaffRoute['run'] });
}
const none = z.object({});
const time = z.number().int().positive();
const short = (max: number, message: string) => z.string().trim().min(1, message).max(max, `Keep this under ${max} characters.`);
const oneOf = <T extends Record<string, unknown>>(o: T) => z.enum(Object.keys(o) as [keyof T & string, ...Array<keyof T & string>]);

// ── Session ───────────────────────────────────────────────────────────────────

get('/me', 'session.use', (ctx, a, { incoming }) => ({
  id: a.id, name: a.name, role: a.role, network: a.network, demo: ctx.isDemo, now: ctx.now(), clockOffset: ctx.clockOffset, idleMinutes: idleLimit(ctx) / MINUTE,
  team: a.teamId ? (ctx.db.one<{ name: string }>('SELECT name FROM teams WHERE id = ?', a.teamId)?.name ?? null) : null,
  channels: channelStatus(ctx.env, ctx.isDemo, isLocal(incoming.url)), phone: phoneStatus(ctx.env, ctx.isDemo), studentOrigin: ctx.env.STUDENT_ORIGIN, workspace: ctx.id,
}));
post('/live', 'session.use', none, (ctx, a) => ({ ticket: ctx.ticket({ kind: 'staff', id: a.id, sid: a.sid, role: a.role, teamId: a.teamId, until: ctx.real() + 8 * HOUR }) }));
post('/signout', 'session.use', z.object({ idle: z.boolean().optional() }), (ctx, a, { body }) => {
  endSessions(ctx, { sid: a.sid }, body.idle ? 'idle' : 'signed_out');
  ctx.audit(a, 'session.signout', 'done', { reason: body.idle ? 'idle' : null });
  ctx.dropSockets((w) => w.kind === 'staff' && w.sid === a.sid, 'signed_out');
  return { ok: true };
});

// ── Students ──────────────────────────────────────────────────────────────────

get('/today', 'today.read', (ctx, a) => todayFor(ctx, a));
get('/students', 'student.list', (ctx, a, { query }) => listStudents(ctx, a, { q: query.get('q') ?? '', stage: query.get('stage') ?? '' }));
get('/pipeline', 'student.list', (ctx, a) => pipelineFor(ctx, a));
get('/students/:id', 'student.read', (ctx, a, { id, query }) => readStudent(ctx, a, id, query.get('before') ? Number(query.get('before')) : null));
get('/programmes', 'programme.read', (ctx, _a, { query }) => ({ now: ctx.now(), programmes: programmesFor(ctx, query.get('course')) }));

post('/students/:id/accept', 'student.accept', none, (ctx, a, { id }) => {
  const s = studentFor(ctx, a, 'student.accept', id);
  if (s.accepted_at) return { ok: true };
  if (!acceptOffer(ctx, id, a.id)) throw conflict('This student has just moved to someone else.', 'moved');
  addEvent(ctx, id, { kind: 'assign', actor: a, data: { accepted: true } });
  ctx.audit(a, 'student.accept', 'done', { target: id });
  touchStudent(ctx, s);
  return { ok: true };
});
post('/students/:id/messages', 'student.contact',
  z.object({ clientId: z.string().min(8).max(64), channel: z.enum(['chat', 'whatsapp', 'sms', 'email']), body: z.string().max(4000).default(''), template: oneOf(TEMPLATES).nullable().default(null), sendAt: time.nullable().default(null) }),
  (ctx, a, { id, body }) => queueMessage(ctx, a, studentFor(ctx, a, 'student.contact', id), body));
post('/students/:id/messages/:other/cancel', 'student.contact', none, (ctx, a, { id, other }) => cancelAction(ctx, a, studentFor(ctx, a, 'student.contact', id), other));
post('/students/:id/messages/:other/release', 'student.contact', none, (ctx, a, { id, other }) => releaseAction(ctx, a, studentFor(ctx, a, 'student.contact', id), other));
post('/students/:id/programmes', 'student.contact', z.object({ clientId: z.string().min(8).max(64), programmes: z.array(z.string()).min(1).max(3) }), (ctx, a, { id, body }) => {
  const s = studentFor(ctx, a, 'student.contact', id);
  if (ctx.db.run('INSERT INTO provider_events (id, provider, received_at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING', `card:${body.clientId}`, 'chat', ctx.real()) !== 1) return { ok: true };
  const chosen = programmesFor(ctx, null).filter((p) => body.programmes.includes(p.id));
  if (!chosen.length) throw badRequest('Choose a programme to send.', 'programme');
  ensureAccepted(ctx, a, s);
  addEvent(ctx, id, { kind: 'card', channel: 'chat', direction: 'out', actor: a, forStudent: true, data: { programmes: chosen.map(({ id: pid, university, title, mode, session, fee, fee_basis, recognition, source, checked_at }) => ({ id: pid, university, title, mode, session, fee, feeBasis: fee_basis, recognition, source, checkedAt: checked_at })) } });
  ctx.db.run('UPDATE students SET waiting_since = NULL, last_out_at = ?, first_reply_at = IFNULL(first_reply_at, ?) WHERE id = ?', ctx.now(), ctx.now(), id);
  touchStudent(ctx, s);
  return { ok: true };
});
post('/students/:id/details', 'student.record',
  z.object({ version: z.number().int(), name: z.string().max(80), language: oneOf(LANGUAGES), course: oneOf(COURSES), ledBy: z.enum(['self', 'guardian', 'unknown']), pass: z.boolean().default(false) }),
  (ctx, a, { id, body }) => {
    const s = studentFor(ctx, a, 'student.record', id);
    saveDetails(ctx, a, s, body);
    // "Not sure yet" belongs to every team, so it never moves anyone.
    if (body.pass && body.course !== 'unsure') passToTeam(ctx, a, studentById(ctx, id)!, teamForCourse(ctx, body.course));
    return { ok: true };
  });
post('/students/:id/notes', 'student.record', z.object({ body: z.string() }), (ctx, a, { id, body }) => {
  const s = studentFor(ctx, a, 'student.record', id);
  addEvent(ctx, id, { kind: 'note', actor: a, body: cleanText(ctx, a, body.body) });
  touchStudent(ctx, s);
  return { ok: true };
});
post('/students/:id/visits', 'student.record', z.object({ body: z.string() }), (ctx, a, { id, body }) => {
  const s = studentFor(ctx, a, 'student.record', id);
  const text = cleanText(ctx, a, body.body);
  ensureAccepted(ctx, a, s);
  addEvent(ctx, id, { kind: 'visit', channel: 'visit', direction: 'in', actor: a, body: text });
  ctx.db.run('UPDATE students SET waiting_since = NULL, first_reply_at = IFNULL(first_reply_at, ?) WHERE id = ?', ctx.now(), id);
  restage(ctx, id, 'The student visited the office');
  touchStudent(ctx, s);
  return { ok: true };
});
const step = z.object({ kind: oneOf(STEP_KINDS), note: z.string().trim().max(200).default(''), dueAt: time, /** The open step that gives way, as the person saw it. */ replaces: z.string().max(40).optional() });
post('/students/:id/steps', 'student.record', step, (ctx, a, { id, body }) => {
  const s = studentFor(ctx, a, 'student.record', id);
  ensureAccepted(ctx, a, s);
  return { id: addStep(ctx, a, s, { ...body, note: body.note ? cleanText(ctx, a, body.note, 200) : '' }) };
});
post('/students/:id/steps/:other/settle', 'student.record', z.object({ result: z.enum(['done', 'missed', 'cancelled']), movedTo: time.nullable().default(null) }), (ctx, a, { id, other, body }) => {
  settleStep(ctx, a, studentFor(ctx, a, 'student.record', id), other, body.result, body.movedTo);
  return { ok: true };
});
post('/students/:id/outcome', 'student.record',
  z.object({ version: z.number().int(), course: oneOf(COURSES), budget: oneOf(BUDGETS), session: short(40, 'Choose a session.'), summary: z.string(), next: step }),
  (ctx, a, { id, body }) => {
    saveOutcome(ctx, a, studentFor(ctx, a, 'student.record', id), { ...body, summary: cleanText(ctx, a, body.summary, 1000), next: { ...body.next, note: body.next.note ? cleanText(ctx, a, body.next.note, 200) : '' } });
    return { ok: true };
  });
post('/students/:id/close', 'student.record', z.object({ version: z.number().int(), reason: oneOf(CLOSE_REASONS) }), (ctx, a, { id, body }) => {
  closeStudent(ctx, a, studentFor(ctx, a, 'student.record', id), body.version, body.reason);
  return { ok: true };
});
post('/students/:id/reopen', 'student.record', z.object({ why: short(200, 'Add a short reason.') }), (ctx, a, { id, body }) => {
  reopenStudent(ctx, a, studentFor(ctx, a, 'student.record', id), cleanText(ctx, a, body.why, 200));
  return { ok: true };
});
post('/students/:id/suggestions/:other', 'student.record', z.object({ accept: z.boolean(), at: time.optional(), replaces: z.string().max(40).optional() }), (ctx, a, { id, other, body }) => {
  settleSuggestion(ctx, a, studentFor(ctx, a, 'student.record', id), other, body);
  return { ok: true };
});
post('/reviews/:id', 'student.identity', z.object({ choice: z.string().max(40) }), (ctx, a, { id, body }) => {
  const r = ctx.db.one<{ id: string; kind: string; student_id: string; other_student_id: string; data: string }>(`SELECT * FROM reviews WHERE id = ? AND state = 'open'`, id);
  if (!r) throw conflict('Someone already answered this.', 'already_done');
  studentFor(ctx, a, 'student.identity', r.student_id);
  if (r.kind === 'same_number') {
    const same = body.choice === 'same';
    const { studentId, held } = resolveSameNumber(ctx, a, r, same);
    for (const m of held) receiveFromStudent(ctx, studentById(ctx, studentId)!, m.channel, m.text, { kind: 'provider', id: 'reviewed' });
    const s = studentById(ctx, studentId)!;
    const helps = s.owner_id === a.id || (s.cover_id === a.id && (s.cover_until ?? 0) > ctx.now());
    return { studentId, helps, helper: s.owner_id && !helps ? (ctx.db.one<{ name: string }>('SELECT name FROM staff WHERE id = ?', s.owner_id)?.name ?? null) : null, link: same && helps ? sendPrivateLink(ctx, a, s) : null };
  }
  const target = body.choice === r.student_id || body.choice === r.other_student_id ? studentById(ctx, body.choice) : null;
  if (!target) throw badRequest('Choose who sent this message.', 'person');
  const { channel, text } = JSON.parse(r.data) as { channel: 'whatsapp' | 'sms' | 'email'; text: string };
  // The words move to the timeline and leave no copy here.
  ctx.db.run(`UPDATE reviews SET state = 'assigned', data = '{}', decided_by = ?, decided_at = ? WHERE id = ?`, a.id, ctx.now(), id);
  receiveFromStudent(ctx, target, channel, text, { kind: 'provider', id: 'reviewed' });
  ctx.audit(a, 'student.identity', 'done', { target: target.id, detail: { sharedNumber: true } });
  return { studentId: target.id };
});

// ── Applications ──────────────────────────────────────────────────────────────

post('/students/:id/applications', 'application.write', z.object({ programmeId: z.string().max(40) }), (ctx, a, { id, body }) => ({ id: addApplication(ctx, a, studentFor(ctx, a, 'application.write', id), body.programmeId) }));
post('/students/:id/applications/:other/move', 'application.write',
  z.object({ version: z.number().int(), stage: z.enum([...APPLICATION_STAGES, 'dropped']), evidence: oneOf(EVIDENCE).nullable().default(null), reason: z.string().trim().max(200).nullable().default(null), others: z.enum(['keep', 'drop']).default('keep') }),
  (ctx, a, { id, other, body }) => {
    moveApplication(ctx, a, studentFor(ctx, a, 'application.write', id), other, { ...body, reason: body.reason ? cleanText(ctx, a, body.reason, 200) : null });
    return { ok: true };
  });
post('/students/:id/applications/:other/ask', 'application.share', z.object({ fields: z.array(oneOf(SHARE_FIELDS)).max(5) }), (ctx, a, { id, other, body }) => {
  askToShare(ctx, a, studentFor(ctx, a, 'application.share', id), other, body.fields);
  return { ok: true };
});
post('/students/:id/applications/:other/share', 'application.share', none, (ctx, a, { id, other }) => shareApplication(ctx, a, studentFor(ctx, a, 'application.share', id), other));

// ── The programme list ────────────────────────────────────────────────────────

const programme = z.object({
  universityId: z.string().max(40).nullable().default(null), university: z.string().trim().max(80).default(''), city: z.string().trim().max(40).default(''),
  course: oneOf(COURSES), title: short(80, 'Enter a title.'), session: short(40, 'Enter a session, for example January 2027.'),
  fee: z.number('Enter the fee.').int('Enter the fee in whole rupees.').min(1_000, 'Enter the whole fee, in rupees.').max(50_00_000, 'That fee looks too high.'),
  instalments: z.number().int().min(1).max(60), exam: short(80, 'Say how exams are held.'),
  approval: z.enum(['keep', 'listed', 'not_listed']).default('keep'), source: z.string().trim().max(80).default(''),
});
get('/programmes/all', 'programme.write', (ctx) => programmeList(ctx));
post('/programmes', 'programme.write', programme, (ctx, a, { body }) => ({ id: addProgramme(ctx, a, body) }));
post('/programmes/:id', 'programme.write', programme.extend({ version: z.number().int() }), (ctx, a, { id, body }) => saveProgramme(ctx, a, id, body.version, body));
post('/programmes/:id/open', 'programme.write', z.object({ open: z.boolean() }), (ctx, a, { id, body }) => {
  openProgramme(ctx, a, id, body.open);
  return { ok: true };
});
post('/universities/:id', 'programme.write', z.object({ name: short(80, 'Enter the name of the university.'), city: short(40, 'Enter the city of the university.') }), (ctx, a, { id, body }) => {
  renameUniversity(ctx, a, id, body);
  return { ok: true };
});

// ── Calls ─────────────────────────────────────────────────────────────────────

function myCall(ctx: Ctx, a: StaffActor, id: string): CallRow {
  const call = callById(ctx, id);
  if (!call || call.staff_id !== a.id) throw new Refusal(404, 'not_available', "This call isn't available to you.");
  return call;
}
post('/students/:id/calls', 'student.contact', z.object({ kind: z.enum(['voice', 'video', 'phone']) }), (ctx, a, { id, body }) => startCall(ctx, a, studentFor(ctx, a, 'student.contact', id), body.kind));
STAFF_ROUTES.push({ method: 'POST', path: '/calls/ice', action: 'student.contact', body: none, run: () => null, slow: (ctx, _a, { incoming }) => icePlan(ctx, isLocal(incoming.url)) });
get('/calls/:id', 'student.contact', (ctx, a, { id }) => {
  const c = myCall(ctx, a, id);
  return { id: c.id, state: c.state, kind: c.kind, answer: c.answer, connectedAt: c.connected_at, seconds: c.connected_at && c.ended_at ? Math.max(1, Math.round((c.ended_at - c.connected_at) / 1000)) : 0, endReason: c.end_reason, studentId: c.student_id, now: ctx.now() };
});
post('/calls/:id/offer', 'student.contact', z.object({ sdp: z.string().max(60_000) }), (ctx, a, { id, body, incoming }) => {
  setOffer(ctx, myCall(ctx, a, id), body.sdp, callRoute(ctx.env, ctx.isDemo, isLocal(incoming.url)) === 'relay');
  return { ok: true };
});
post('/calls/:id/connected', 'student.contact', none, (ctx, a, { id }) => {
  reportConnected(ctx, myCall(ctx, a, id), 'staff');
  return { ok: true };
});
post('/calls/:id/end', 'student.contact', z.object({ failed: z.boolean().default(false) }), (ctx, a, { id, body }) => {
  endCall(ctx, myCall(ctx, a, id), 'staff', body.failed ? 'failed' : undefined);
  return { ok: true };
});

// ── Team ──────────────────────────────────────────────────────────────────────

get('/team', 'team.read', (ctx, a) => teamFloor(ctx, a));
get('/enquiries', 'team.read', (ctx, a) => newEnquiries(ctx, a));
post('/students/:id/reassign', 'student.reassign', z.object({ to: z.string().max(40), note: z.string(), version: z.number().int() }), (ctx, a, { id, body }) => {
  reassign(ctx, a, studentFor(ctx, a, 'student.reassign', id), body.to, cleanText(ctx, a, body.note, 300), body.version);
  return { ok: true };
});
post('/students/:id/takeover', 'student.takeover', z.object({ version: z.number().int() }), (ctx, a, { id, body }) => {
  reassign(ctx, a, studentFor(ctx, a, 'student.takeover', id), a.id, `${firstName(a.name)} took over`, body.version);
  return { ok: true };
});
post('/people/:id/shift', 'shift.write', z.object({ onShift: z.boolean(), awayUntil: time.nullable().default(null) }), (ctx, a, { id, body }) => {
  setShift(ctx, a, id, body);
  return { ok: true };
});
post('/people/:id/cover', 'shift.write', z.object({ to: z.string().max(40), until: time }), (ctx, a, { id, body }) => ({ covered: coverStudents(ctx, a, id, body.to, body.until) }));

post('/people/:id/share-out', 'student.reassign', none, (ctx, a, { id }) => shareOut(ctx, a, id));

// ── People: the yes, the no and the stop ──────────────────────────────────────

const why = z.object({ why: short(200, 'Add a short reason.') });
get('/people', 'people.read', (ctx, a) => peopleView(ctx, a));
get('/people/opened', 'people.read', (ctx, a) => ({ opened: openedToday(ctx, a) }));
post('/people/:id/answer', 'person.approve', z.object({ at: time, yes: z.boolean() }), (ctx, a, { id, body }) => {
  answerPerson(ctx, a, id, body);
  return { ok: true };
});
post('/people/:id/stop', 'person.stop', why, (ctx, a, { id, body }) => {
  stopPerson(ctx, a, id, cleanText(ctx, a, body.why, 200));
  return { ok: true };
});
post('/people/:id/reopen', 'person.approve', none, (ctx, a, { id }) => reopenPerson(ctx, a, id));
/** From IT the same wish is only a question. */
post('/people/:id/ask', 'person.access', none, (ctx, a, { id }) => reopenPerson(ctx, a, id));

// ── Business and security ─────────────────────────────────────────────────────

get('/business', 'business.read', (ctx, a, { query }) => {
  const days = Math.min(365, Math.max(1, Number(query.get('days')) || 30));
  ctx.audit(a, 'business.view', 'allowed', { detail: { days } });
  return businessView(ctx, days);
});
get('/alerts', 'alert.read', (ctx) => ({ now: ctx.now(), alerts: alertList(ctx), stops: recentStops(ctx) }));
post('/alerts/:id/resolve', 'alert.resolve', z.object({ note: short(200, 'Say what you found.') }), (ctx, a, { id, body }) => {
  resolveAlert(ctx, a, id, cleanText(ctx, a, body.note, 200));
  return { ok: true };
});
get('/audit', 'audit.read', (ctx, a, { query }) => {
  const f = { person: query.get('person') ?? '', action: query.get('action') ?? '', decision: query.get('decision') ?? '', student: (query.get('student') ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(-5), before: query.get('before') ? Number(query.get('before')) : null };
  if (!f.before) ctx.audit(a, 'audit.view', 'allowed', { detail: { filtered: !!(f.person || f.action || f.decision || f.student) } });
  return { now: ctx.now(), ...auditList(ctx, f), people: ctx.db.all('SELECT id, name FROM staff ORDER BY name') };
});
post('/audit/verify', 'audit.read', none, (ctx) => verifyLog(ctx));
get('/actions/:id', 'audit.read', (ctx, _a, { id }) => {
  const found = actionEvidence(ctx, id);
  if (!found) throw new Refusal(404, 'not_found', 'There is no message with this reference.');
  return found;
});
get('/access', 'device.read', (ctx) => accessView(ctx));
post('/devices/:id/approve', 'device.approve', z.object({ confirm: z.string().max(12), assetTag: short(30, 'Enter the asset tag.'), officeId: z.string().max(40), people: z.array(z.string().max(40)).max(20) }), (ctx, a, { id, body }) => {
  approveDevice(ctx, a, id, body);
  return { ok: true };
});
post('/devices/:id/revoke', 'access.revoke', why, (ctx, a, { id, body }) => {
  revokeDevice(ctx, a, id, cleanText(ctx, a, body.why, 200));
  return { ok: true };
});
post('/people/:id/end-sessions', 'access.revoke', why, (ctx, a, { id, body }) => {
  endStaffSessions(ctx, a, id, cleanText(ctx, a, body.why, 200));
  return { ok: true };
});
post('/people/:id/signin-code', 'person.access', none, (ctx, a, { id }) => ({ code: issueSignInCode(ctx, a, id) }));
const person = { name: short(60, 'Enter their full name.'), role: oneOf(ROLE_LABEL), teamId: z.string().max(40).nullable().default(null), languages: z.array(oneOf(LANGUAGES)).max(10).default([]), capacity: z.number().int().min(1, 'Enter at least one place.').max(200, 'Enter 200 places or fewer.').default(10) };
post('/people', 'person.access', z.object({ ...person, login: short(30, 'Choose a login.'), devices: z.array(z.string().max(40)).max(60).default([]) }), (ctx, a, { body }) => addPerson(ctx, a, body));
post('/people/:id/details', 'person.access', z.object(person), (ctx, a, { id, body }) => changePerson(ctx, a, id, body));
post('/people/:id/start-code', 'person.access', none, (ctx, a, { id }) => newStartCode(ctx, a, id));
post('/devices/:id/people', 'device.approve', z.object({ people: z.array(z.string().max(40)).max(200) }), (ctx, a, { id, body }) => {
  setBrowserPeople(ctx, a, id, body.people);
  return { ok: true };
});
post('/forms', 'form.write', z.object({ label: short(60, 'Name the form, for example the page it is on.'), consent: z.string().trim().min(20, 'Copy the whole sentence next to the tick box.').max(600), channels: z.array(z.enum(PERMISSION_CHANNELS)).max(4) }), (ctx, a, { body }) => connectForm(ctx, a, body));
post('/forms/:id/close', 'form.write', none, (ctx, a, { id }) => {
  closeForm(ctx, a, id);
  return { ok: true };
});
post('/networks', 'network.write', z.object({ officeId: z.string().max(40), label: short(60, 'Name this network.'), cidr: short(60, 'Enter an address.'), checked: z.boolean().default(false) }), (ctx, a, { body }) => {
  addNetwork(ctx, a, body);
  return { ok: true };
});
post('/networks/:id/remove', 'network.write', none, (ctx, a, { id }) => {
  removeNetwork(ctx, a, id);
  return { ok: true };
});

// ── Doors that stay shut. They exist so an attempt is refused and recorded ────

get('/students/:id/contact', 'contact.reveal', () => null);
post('/export', 'student.export', none, () => null);
