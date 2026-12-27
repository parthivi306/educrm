import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  APPLICATION_STAGES, APPLICATION_STAGE_LABEL, BUDGETS, CLOSE_REASONS, COURSES, EVIDENCE, LANGUAGES, SHARE_FIELDS, STEP_KINDS, isUndecided,
  type ApplicationStage, type Budget, type CloseReason, type CourseId, type Evidence, type Language, type ShareField, type StepKind,
} from '../../shared/domain.ts';
import { findContacts } from '../../shared/contacts.ts';
import { dayAndTimeIn } from '../../shared/time.ts';
import { Button, Choice, Dialog, Field, Notice, Tick, useDo, useToast } from '../../ui/kit.tsx';
import { firstName, listed } from '../../ui/words.ts';
import { refresh } from '../lib/refresh.ts';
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
    if (ok) {
      if (said) toast(said);
      onDone?.();
    }
    // A refused change usually means the screen was out of date, so refresh either way. By then the
    // screen has moved on, so a student who was just passed to someone else is not asked for again.
    void refresh(queries, ['student', studentId], ['today']);
    return ok;
  };
  return { ...state, change };
}
/** Checked while typing as well as on the server. */
export const contactWarning = (text: string) => (findContacts(text).length ? 'Remove the phone number, email or payment ID. Contact details are never kept in notes.' : null);

const saidNoCalls = (record: StudentRecord) => record.permissions.call?.allowed === false;
/** What a new next step starts with. */
const usualStep = (record: StudentRecord): StepKind => (saidNoCalls(record) ? 'message' : 'callback');
const stepHint = (record: StudentRecord, kind: StepKind) => (kind === 'callback' && saidNoCalls(record) ? `${firstName(record.student.name)} stopped calls, so the Call button is off. Plan something else, or ask first.` : undefined);

interface DialogProps {
  record: StudentRecord;
  onClose: () => void;
}

// ── Counselling outcome, saved together with the next step ───────────────────

export const SESSIONS = ['January 2027', 'July 2027', 'Not decided'];

export function OutcomeDialog({ record, onClose }: DialogProps) {
  const { student, outcome, step } = record;
  const name = firstName(student.name);
  const [course, setCourse] = useState(outcome?.course ?? student.course);
  const [budget, setBudget] = useState<Budget>((outcome?.budget as Budget) ?? 'unknown');
  const [session, setSession] = useState(outcome?.session ?? SESSIONS[0]!);
  const [summary, setSummary] = useState('');
  const [kind, setKind] = useState<StepKind>(step?.kind ?? usualStep(record));
  const [due, setDue] = useState<number | null>(step && step.due_at > record.now ? step.due_at : (quickTimes(record.now)[1] ?? null));
  const [note, setNote] = useState(step?.note ?? '');
  const { busy, error, change } = useChange(student.id, onClose);
  const warn = contactWarning(summary) ?? contactWarning(note);
  const save = () => void change('/outcome', { version: student.version, course, budget, session, summary, next: { kind, note, dueAt: due, replaces: step?.id } }, 'Outcome and next step saved');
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
          <Field label="Next step" hint={stepHint(record, kind)}>{(id, by) => <select id={id} aria-describedby={by} className="field" value={kind} onChange={(e) => setKind(e.target.value as StepKind)}>{entries(STEP_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
          <When label="When" value={due} onChange={setDue} now={record.now} />
          <Field label="Note" hint="Optional" error={contactWarning(note)}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
          {step && (kind !== step.kind || due !== step.due_at) && <Replaces step={step} now={record.now} />}
        </section>
      </div>
    </Dialog>
  );
}

// ── Next steps ────────────────────────────────────────────────────────────────

/** Names the promise that gives way. */
function Replaces({ step, now }: { step: NonNullable<StudentRecord['step']>; now: number }) {
  return <Notice tone="due" title={`Replaces: ${STEP_KINDS[step.kind]}, ${dayAndTimeIn(step.due_at, now)}`}>{step.note ? `${step.note.replace(/\.$/, '')}. ` : ''}It stays on the timeline.</Notice>;
}

/** Shown before a suggestion takes the place of something already promised. */
export function ReplaceDialog({ record, at, note, busy, onClose, onReplace }: DialogProps & { at: number; note: string; busy: boolean; onReplace: () => void }) {
  const { step, now } = record;
  if (!step) return null;
  const line = (kind: StepKind, due: number, said: string) => <dd><b>{STEP_KINDS[kind]}</b>, {dayAndTimeIn(due, now)}{said && <span className="block text-sm text-soft">{said}</span>}</dd>;
  return (
    <Dialog title="Replace what is already planned?" onClose={onClose} footer={<><Button onClick={onClose}>Keep the planned one</Button><Button kind="primary" busy={busy} onClick={onReplace}>Replace it</Button></>}>
      <dl className="space-y-2.5">
        <div className="rounded-md border border-due-line bg-due-tint px-3.5 py-2.5"><dt className="text-sm text-due">Planned now, and would go</dt>{line(step.kind, step.due_at, step.note)}</div>
        <div className="rounded-md border border-leaf-line bg-leaf-wash px-3.5 py-2.5"><dt className="text-sm text-leaf">Would take its place</dt>{line('callback', at, note)}</div>
      </dl>
      <p className="text-sm text-soft">Every student has one next step, so it is always clear what comes next. The timeline keeps both.</p>
    </Dialog>
  );
}

export function StepDialog({ record, onClose, again }: DialogProps & { again?: boolean }) {
  const { student, step } = record;
  const [kind, setKind] = useState<StepKind>(step?.kind ?? usualStep(record));
  const [note, setNote] = useState(step?.note ?? '');
  const [due, setDue] = useState<number | null>(!again && step && step.due_at > record.now ? step.due_at : (quickTimes(record.now)[0] ?? null));
  const { busy, error, change } = useChange(student.id, onClose);
  const save = () =>
    again && step
      ? void change(`/steps/${step.id}/settle`, { result: 'missed', movedTo: due }, `Marked as missed. Next try ${dayAndTimeIn(due!, record.now)}`)
      : void change('/steps', { kind, note, dueAt: due, replaces: step?.id }, `Next step set for ${dayAndTimeIn(due!, record.now)}`);
  return (
    <Dialog title={again ? `No answer from ${firstName(student.name)}. When will you try again?` : step ? 'Change the next step' : 'Set the next step'} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!due || !!contactWarning(note)} onClick={save}>{again ? 'Save new time' : 'Save next step'}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      {!again && <Field label="What will happen?" hint={stepHint(record, kind)}>{(id, by) => <select id={id} aria-describedby={by} className="field" value={kind} onChange={(e) => setKind(e.target.value as StepKind)}>{entries(STEP_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>}
      <When label="When" value={due} onChange={setDue} now={record.now} />
      {!again && <Field label="Note" hint="Optional" error={contactWarning(note)}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>}
      {!again && step && <Replaces step={step} now={record.now} />}
      {again && step && step.missed >= 2 && <Notice tone="due">This will be attempt {step.missed + 2}. Your team lead sees students after three missed attempts, so someone can help.</Notice>}
    </Dialog>
  );
}

// ── Correcting what is known ─────────────────────────────────────────────────

type LedBy = StudentRecord['student']['ledBy'];
const LED_BY: Record<LedBy, string> = { unknown: 'Not asked yet', self: 'The student, 18 or older', guardian: 'A parent or guardian' };

/** Names from a WhatsApp profile are often wrong, and people change their minds about the course. */
export function DetailsDialog({ record, onClose, onPassed }: DialogProps & { onPassed: () => void }) {
  const { student } = record;
  const [name, setName] = useState(student.name);
  const [language, setLanguage] = useState<Language>(student.language);
  const [course, setCourse] = useState(student.course);
  const [ledBy, setLedBy] = useState<LedBy>(student.ledBy);
  const [who, setWho] = useState<'keep' | 'pass'>('keep');
  const level = COURSES[course as CourseId]?.level ?? '';
  // "Not sure yet" belongs to every team, so it never moves anyone.
  const elsewhere = !!level && level !== student.teamLevel;
  const pass = elsewhere && who === 'pass';
  const first = firstName(name) || 'this student';
  const { busy, error, change } = useChange(student.id, () => { onClose(); if (pass) onPassed(); });
  const save = () => void change('/details', { version: student.version, name, language, course, ledBy, pass }, pass ? `${first} went to the ${level} team, with the whole timeline` : 'Details saved');
  return (
    <Dialog title={`Correct ${firstName(student.name)}'s details`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={name.trim().length < 2 || !!contactWarning(name)} onClick={save}>{pass ? 'Save and pass on' : 'Save details'}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Field label="Full name" error={contactWarning(name)}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Course">{(id) => <select id={id} className="field" value={course} onChange={(e) => setCourse(e.target.value)}>{entries(COURSES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}</select>}</Field>
        <Field label="Language">{(id) => <select id={id} className="field" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>{entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
      </div>
      <Field label="Who enquired?" hint={ledBy === 'unknown' ? 'Ask before going further. Under 18, a parent or guardian should enquire.' : undefined}>{(id, by) => <select id={id} aria-describedby={by} className="field" value={ledBy} onChange={(e) => setLedBy(e.target.value as LedBy)}>{entries(LED_BY).filter(([k]) => k !== 'unknown' || student.ledBy === 'unknown').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
      {elsewhere && (
        <Choice label={`${COURSES[course as CourseId].label} belongs to the ${level} team`} value={who} onChange={setWho}
          options={[{ value: 'keep', label: `Keep ${first} with me` }, { value: 'pass', label: `Pass ${first} to that team`, note: 'The whole timeline goes along, and someone who speaks the same language takes over.' }]} />
      )}
      <p className="text-sm text-soft">Phone and email aren't here. Only the student can change those, on the private page.</p>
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
  const [rest, setRest] = useState<'keep' | 'drop' | null>(null);
  const { busy, error, change } = useChange(record.student.id, onClose);
  const proof = NEEDS_PROOF.has(stage);
  // Enrolling somewhere usually settles the rest, but that is for the student and the counsellor to say.
  const others = stage === 'enrolled' && stage !== a.stage ? record.applications.filter((o) => o.id !== a.id && isUndecided(o.stage)) : [];
  const ready = stage !== a.stage && (!proof || evidence) && (!others.length || rest) && (stage !== 'dropped' || (reason.trim() && !contactWarning(reason)));
  return (
    <Dialog title={`${a.university}, ${a.title}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind={stage === 'dropped' ? 'danger' : 'primary'} busy={busy} disabled={!ready} onClick={() => void change(`/applications/${a.id}/move`, { version: a.version, stage, evidence, reason: stage === 'dropped' ? reason : null, others: rest ?? 'keep' }, `${a.university}: ${APPLICATION_STAGE_LABEL[stage]}`)}>Save progress</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Choice label="Where is this application now?" value={stage} onChange={setStage} columns={2}
        options={[...APPLICATION_STAGES, 'dropped' as const].map((s) => ({ value: s, label: APPLICATION_STAGE_LABEL[s], note: s === a.stage ? 'Now' : undefined, disabled: s === 'classes' && a.stage !== 'enrolled' && a.stage !== 'classes' }))} />
      {proof && stage !== a.stage && <Choice label="How do you know?" value={evidence} onChange={setEvidence} options={entries(EVIDENCE).map(([value, label]) => ({ value, label }))} />}
      {others.length > 0 && (
        <Choice label={`What about ${others.length === 1 ? `${others[0]!.university}, ${others[0]!.title}` : `the other ${others.length} applications`}?`} value={rest} onChange={setRest} columns={2}
          options={[{ value: 'keep', label: 'Keep open', note: `${firstName(record.student.name)} has not decided` }, { value: 'drop', label: 'Not pursuing', note: `Enrolled at ${a.university}` }]} />
      )}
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
