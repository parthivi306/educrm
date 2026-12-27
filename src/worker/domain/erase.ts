import { SYSTEM, type Ctx, type GuestActor } from '../context.ts';
import { endCall, type CallRow } from '../gateway/calls.ts';
import { serveQueue } from './allocate.ts';
import { addEvent, studentById, touchStudent, type StudentRow } from './students.ts';

/** Who they are, what was agreed and what was planned. Every one of these belongs to one student only. */
const PERSONAL = ['contacts', 'permissions', 'applications', 'offers', 'outcomes', 'suggestions', 'next_steps', 'guests', 'invitations'];

/**
 * The student takes everything back. Only their own private page can ask for it.
 *
 * What names them or quotes them is deleted. What stays says that something happened and never to whom:
 * the activity log, the outline of messages and calls, and one empty entry under a random id.
 */
export function eraseStudent(ctx: Ctx, guest: GuestActor, student: StudentRow): { ok: true } {
  const { id } = student;
  const call = ctx.db.one<CallRow>(`SELECT * FROM calls WHERE student_id = ? AND state <> 'ended' LIMIT 1`, id);
  if (call) endCall(ctx, call, 'student');
  forgetRelatives(ctx, id);

  const stopped = ctx.db.run(`UPDATE actions SET state = 'cancelled', reason = 'Details deleted', settled_at = ? WHERE student_id = ? AND state IN ('queued','held')`, ctx.now(), id);
  ctx.db.run(`UPDATE actions SET body = '', contact_ref = NULL, client_id = NULL, event_id = NULL WHERE student_id = ?`, id);
  // The provider that a test workspace imitates forgets too.
  if (ctx.isDemo) ctx.db.run('DELETE FROM sim_messages WHERE fingerprint IN (SELECT fingerprint FROM contacts WHERE student_id = ?)', id);

  // This entry keeps the highest number, so no number is ever used twice. It also tells an open screen why the record is gone.
  const mark = addEvent(ctx, id, { kind: 'erased', actor: guest });
  ctx.db.run('DELETE FROM events WHERE student_id = ? AND id <> ?', id, mark);
  for (const table of PERSONAL) ctx.db.run(`DELETE FROM ${table} WHERE student_id = ?`, id);
  // The form's own number stays, so a website that sends the enquiry again doesn't bring them back.
  ctx.db.run('UPDATE enquiries SET university_pref = NULL, campaign = NULL WHERE student_id = ?', id);
  ctx.unschedule('offer_expiry', id);
  ctx.db.run('DELETE FROM students WHERE id = ?', id);

  ctx.dropSockets((w) => w.kind === 'guest' && w.id === id, 'erased');
  ctx.audit(guest, 'student.erase', 'done', { target: id, detail: { scheduledMessagesStopped: stopped } });
  touchStudent(ctx, student);
  serveQueue(ctx, student.team_id);
  return { ok: true };
}

/** Open questions about two people on one number have only one person left. */
function forgetRelatives(ctx: Ctx, id: string): void {
  for (const r of ctx.db.all<{ id: string; kind: string; student_id: string; other_student_id: string }>(`SELECT id, kind, student_id, other_student_id FROM reviews WHERE state = 'open' AND (student_id = ?1 OR other_student_id = ?1)`, id)) {
    ctx.db.run('DELETE FROM reviews WHERE id = ?', r.id);
    const other = studentById(ctx, r.student_id === id ? r.other_student_id : r.student_id);
    if (!other) continue;
    // Nobody can say any more whose message it was, so the counsellor asks the one who is still here.
    if (r.kind === 'shared_message') addEvent(ctx, other.id, { kind: 'system', actor: SYSTEM, body: 'A message from the shared number was deleted, because the other person on this number deleted their details. Ask whether it was theirs.' });
    touchStudent(ctx, other);
  }
}
