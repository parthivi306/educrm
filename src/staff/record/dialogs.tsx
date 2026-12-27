import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  APPLICATION_STAGES, APPLICATION_STAGE_LABEL, BUDGETS, CLOSE_REASONS, COURSES, EVIDENCE, SHARE_FIELDS, STEP_KINDS,
  type ApplicationStage, type Budget, type CloseReason, type Evidence, type ShareField, type StepKind,
} from '../../shared/domain.ts';
import { findContacts } from '../../shared/contacts.ts';
import { dayAndTime } from '../../shared/time.ts';
import { Button, Choice, Dialog, Field, Notice, Tick, useDo, useToast } from '../../ui/kit.tsx';
import { firstName, listed } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { Application, StudentRecord } from '../lib/types.ts';
import { When, quickTimes } from './When.tsx';

const entries = <K extends string, V>(o: Record<K, V>) => Object.entries(o) as Array<[K, V]>;

/** Runs a change, refreshes the record, and closes the dialog only when it worked. */
export function useChange(studentId: string, onDone?: () => void) {
  const { api } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const state = useDo();
  const change = async (path: string, data: unknown, said?: string) => {
    const ok = await state.run(() => api.post(`/students/${studentId}${path}`, data));
    // A refused change usually means the screen was out of date, so refresh either way.
    void queries.invalidateQueries({ queryKey: ['student', studentId] });
    void queries.invalidateQueries({ queryKey: ['today'] });
    if (ok) {
      if (said) toast(said);
      onDone?.();
    }
    return ok;
  };
  return { ...state, change };
}
/** Checked while typing as well as on the server. */
export const contactWarning = (text: string) => (findContacts(text).length ? 'Remove the phone number, email or payment ID. Contact details are never kept in notes.' : null);

interface DialogProps {
  record: StudentRecord;
  onClose: () => void;
}

// ── Counselling outcome, saved together with the next step ───────────────────

const SESSIONS = ['January 2027', 'July 2027', 'Not decided'];

export function OutcomeDialog({ record, onClose }: DialogProps) {
  const { student, outcome, step } = record;
  const name = firstName(student.name);
  const [course, setCourse] = useState(outcome?.course ?? student.course);
  const [budget, setBudget] = useState<Budget>((outcome?.budget as Budget) ?? 'unknown');
  const [session, setSession] = useState(outcome?.session ?? SESSIONS[0]!);
  const [summary, setSummary] = useState('');
  const [kind, setKind] = useState<StepKind>((step?.kind as StepKind) ?? 'callback');
  const [due, setDue] = useState<number | null>(step && step.due_at > record.now ? step.due_at : (quickTimes(record.now)[1] ?? null));
  const [note, setNote] = useState(step?.note ?? '');
  const { busy, error, change } = useChange(student.id, onClose);
  const warn = contactWarning(summary) ?? contactWarning(note);
  const save = () => void change('/outcome', { version: student.version, course, budget, session, summary, next: { kind, note, dueAt: due } }, 'Outcome and next step saved');
  return (
    <Dialog wide title={`What did you and ${name} agree?`} onClose={onClose}
      footer={<><span className="mr-auto text-sm text-soft">Both parts are saved together.</span><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!summary.trim() || !due || !!warn} onClick={save}>Save outcome</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        <section className="space-y-3" aria-label="Outcome">
          <h3>Outcome</h3>
          <Field label="In a few words" error={contactWarning(summary)}>
            {(id, by) => <textarea id={id} aria-describedby={by} rows={4} maxLength={1000} className="field" placeholder={`What matters to ${name}, and what is still open?`} value={summary} onChange={(e) => setSummary(e.target.value)} autoFocus />}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Course">{(id) => <select id={id} className="field" value={course} onChange={(e) => setCourse(e.target.value)}>{entries(COURSES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}</select>}</Field>
            <Field label="Session">{(id) => <select id={id} className="field" value={session} onChange={(e) => setSession(e.target.value)}>{SESSIONS.map((s) => <option key={s}>{s}</option>)}</select>}</Field>
          </div>
          <Field label="Budget for the full programme">{(id) => <select id={id} className="field" value={budget} onChange={(e) => setBudget(e.target.value as Budget)}>{entries(BUDGETS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        </section>
        <section className="space-y-3" aria-label="Next step">
          <h3>What happens next</h3>
          <Field label="Next step">{(id) => <select id={id} className="field" value={kind} onChange={(e) => setKind(e.target.value as StepKind)}>{entries(STEP_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
          <When label="When" value={due} onChange={setDue} now={record.now} />
          <Field label="Note" hint="Optional" error={contactWarning(note)}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        </section>
      </div>
    </Dialog>
  );
}

// ── Next steps ────────────────────────────────────────────────────────────────

export function StepDialog({ record, onClose, again }: DialogProps & { again?: boolean }) {
  const { student, step } = record;
  const [kind, setKind] = useState<StepKind>(step?.kind ?? 'callback');
  const [note, setNote] = useState(step?.note ?? '');
  const [due, setDue] = useState<number | null>(quickTimes(record.now)[0] ?? null);
  const { busy, error, change } = useChange(student.id, onClose);
  const save = () =>
    again && step
      ? void change(`/steps/${step.id}/settle`, { result: 'missed', movedTo: due }, `Marked as missed. Next try ${dayAndTime(due!, record.now)}`)
      : void change('/steps', { kind, note, dueAt: due }, `Next step set for ${dayAndTime(due!, record.now)}`);
  return (
    <Dialog title={again ? `No answer from ${firstName(student.name)}. When will you try again?` : step ? 'Change the next step' : 'Set the next step'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!due || !!contactWarning(note)} onClick={save}>{again ? 'Save new time' : 'Save next step'}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      {!again && <Field label="What will happen?">{(id) => <select id={id} className="field" value={kind} onChange={(e) => setKind(e.target.value as StepKind)}>{entries(STEP_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>}
      <When label="When" value={due} onChange={setDue} now={record.now} />
      {!again && <Field label="Note" hint="Optional" error={contactWarning(note)}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>}
      {again && step && step.missed >= 2 && <Notice tone="due">This will be attempt {step.missed + 2}. Your team lead sees students after three missed attempts, so someone can help.</Notice>}
    </Dialog>
  );
}

// ── Free text: notes and office visits ────────────────────────────────────────

export function TextDialog({ record, onClose, kind }: DialogProps & { kind: 'note' | 'visit' }) {
  const [text, setText] = useState('');
  const { busy, error, change } = useChange(record.student.id, onClose);
  const visit = kind === 'visit';
  const warn = contactWarning(text);
  return (
    <Dialog title={visit ? 'Write down an office visit' : 'Add a note'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!text.trim() || !!warn} onClick={() => void change(visit ? '/visits' : '/notes', { body: text }, visit ? 'Visit added to the timeline' : 'Note added')}>{visit ? 'Add visit' : 'Add note'}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Field label={visit ? 'What did you talk about?' : 'Note'} hint={visit ? 'This counts as speaking with the student.' : 'Only staff can see this.'} error={warn}>
        {(id, by) => <textarea id={id} aria-describedby={by} rows={4} maxLength={2000} className="field" value={text} onChange={(e) => setText(e.target.value)} autoFocus />}
      </Field>
    </Dialog>
  );
}

// ── Closing and reopening ─────────────────────────────────────────────────────

export function CloseDialog({ record, onClose }: DialogProps) {
  const [reason, setReason] = useState<CloseReason | null>(null);
  const { busy, error, change } = useChange(record.student.id, onClose);
  return (
    <Dialog title={`Close ${firstName(record.student.name)}'s record`} onClose={onClose}
      footer={<><Button onClick={onClose}>Keep open</Button><Button kind="danger" busy={busy} disabled={!reason} onClick={() => void change('/close', { version: record.student.version, reason }, 'Closed. Scheduled messages were cancelled')}>Close record</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Choice label="Why?" value={reason} onChange={setReason} options={entries(CLOSE_REASONS).map(([value, label]) => ({ value, label }))} columns={2} />
      <p className="text-sm text-soft">The timeline stays. The next step and any scheduled messages are cancelled. If the student writes again, the record reopens by itself.</p>
    </Dialog>
  );
}
export function ReopenDialog({ record, onClose }: DialogProps) {
  const [why, setWhy] = useState('');
  const { busy, error, change } = useChange(record.student.id, onClose);
  return (
    <Dialog title="Reopen this student" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!why.trim() || !!contactWarning(why)} onClick={() => void change('/reopen', { why }, 'Reopened')}>Reopen</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Field label="Why?" hint="Permissions stay exactly as the student left them." error={contactWarning(why)}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)} autoFocus />}</Field>
    </Dialog>
  );
}

// ── Applications ──────────────────────────────────────────────────────────────

const NEEDS_PROOF = new Set<ApplicationStage>(['submitted', 'enrolled', 'classes']);

export function MoveDialog({ record, application: a, onClose }: DialogProps & { application: Application }) {
  const next = APPLICATION_STAGES[APPLICATION_STAGES.indexOf(a.stage as (typeof APPLICATION_STAGES)[number]) + 1];
  const [stage, setStage] = useState<ApplicationStage>(next ?? a.stage);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [reason, setReason] = useState('');
  const { busy, error, change } = useChange(record.student.id, onClose);
  const proof = NEEDS_PROOF.has(stage);
  const ready = stage !== a.stage && (!proof || evidence) && (stage !== 'dropped' || (reason.trim() && !contactWarning(reason)));
  return (
    <Dialog title={`${a.university}, ${a.title}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind={stage === 'dropped' ? 'danger' : 'primary'} busy={busy} disabled={!ready} onClick={() => void change(`/applications/${a.id}/move`, { version: a.version, stage, evidence, reason: stage === 'dropped' ? reason : null }, `${a.university}: ${APPLICATION_STAGE_LABEL[stage]}`)}>Save progress</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Choice label="Where is this application now?" value={stage} onChange={setStage} columns={2}
        options={[...APPLICATION_STAGES, 'dropped' as const].map((s) => ({ value: s, label: APPLICATION_STAGE_LABEL[s], note: s === a.stage ? 'Now' : undefined, disabled: s === 'classes' && a.stage !== 'enrolled' && a.stage !== 'classes' }))} />
      {proof && stage !== a.stage && <Choice label="How do you know?" value={evidence} onChange={setEvidence} options={entries(EVIDENCE).map(([value, label]) => ({ value, label }))} />}
      {stage === 'dropped' && <Field label="Why not?" error={contactWarning(reason)}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>}
    </Dialog>
  );
}

export function AskDialog({ record, application: a, onClose }: DialogProps & { application: Application }) {
  const name = firstName(record.student.name);
  const [fields, setFields] = useState<ShareField[]>(a.shareFields.length ? a.shareFields : ['name', 'mobile', 'programme']);
  const { busy, error, change } = useChange(record.student.id, onClose);
  return (
    <Dialog title={`Ask ${name} before sharing`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!fields.length} onClick={() => void change(`/applications/${a.id}/ask`, { fields }, `${name} can now answer on the private page`)}>Ask {name}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <p>{a.university} would receive only what you tick here. {name} answers on the private page, and can take it back later.</p>
      <div className="space-y-2.5">
        {entries(SHARE_FIELDS).map(([k, label]) => <Tick key={k} checked={fields.includes(k)} onChange={(on) => setFields(on ? [...fields, k] : fields.filter((f) => f !== k))}>{label}</Tick>)}
      </div>
      {a.share === 'agreed' && <Notice tone="due">{name} agreed to {listed(a.shareFields.map((f) => SHARE_FIELDS[f].toLowerCase()))}. A different list is a new question, so the earlier yes stops counting.</Notice>}
    </Dialog>
  );
}
