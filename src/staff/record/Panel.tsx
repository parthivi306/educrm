import { CalendarBlank, Check, LockKey, Minus, Plus, X } from '@phosphor-icons/react';
import { useState, type ReactNode } from 'react';
import { APPLICATION_STAGES, APPLICATION_STAGE_LABEL, BUDGETS, CHANNELS, EVIDENCE, PERMISSION_CHANNELS, SHARE_FIELDS, SHARE_LABEL, STEP_KINDS, type Budget } from '../../shared/domain.ts';
import { can } from '../../shared/policy.ts';
import { HOUR, dayAndTime, dayAndTimeIn, duration, fullDate, workingTimeBetween } from '../../shared/time.ts';
import { Button, Tag, cx } from '../../ui/kit.tsx';
import { courseName, firstName, listed, sourceName } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { Application, StudentRecord } from '../lib/types.ts';
import { AskDialog, MoveDialog, StepDialog, useChange } from './dialogs.tsx';
import { usePrivateLink } from './link.ts';
import { WhyThem } from './WhyThem.tsx';

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-line px-5 py-4 last:border-0">
      <div className="mb-2 flex min-h-8 items-center justify-between gap-2"><h2 className="text-base">{title}</h2>{action}</div>
      {children}
    </section>
  );
}

export function Panel({ record, onOutcome, onProgrammes, onDetails }: { record: StudentRecord; onOutcome: () => void; onProgrammes: () => void; onDetails: () => void }) {
  const { me } = useSession();
  const { student } = record;
  // A team lead reads every record in the team, and writes only in their own.
  const writes = student.own && can(me.role, 'student.record');
  const open = student.stage !== 'closed';
  const link = usePrivateLink(record);
  const unasked = PERMISSION_CHANNELS.some((c) => !record.permissions[c]);
  return (
    <div>
      <NextStep record={record} writes={writes && open} />
      <Section title="Counselling" action={writes && open && <Button size="sm" kind="quiet" onClick={onOutcome}>{record.outcome ? 'Update' : 'Record outcome'}</Button>}>
        {record.outcome ? (
          <>
            <p>{record.outcome.summary}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
              <dt className="text-soft">Budget</dt><dd>{BUDGETS[record.outcome.budget as Budget]}</dd>
              <dt className="text-soft">Session</dt><dd>{record.outcome.session}</dd>
              <dt className="text-soft">Saved</dt><dd>{firstName(record.outcome.by_name)}, {fullDate(record.outcome.created_at)}</dd>
            </dl>
          </>
        ) : <p className="text-sm text-soft">Not counselled yet. Record what you agree after the first real conversation.</p>}
      </Section>
      <Section title="Applications" action={writes && open && <Button size="sm" kind="quiet" icon={<Plus size={14} aria-hidden />} onClick={onProgrammes}>Compare and add</Button>}>
        {record.applications.length ? <ul className="space-y-3">{record.applications.map((a) => <ApplicationRow key={a.id} record={record} a={a} writes={writes && open} />)}</ul> : <p className="text-sm text-soft">No programme shortlisted yet.</p>}
      </Section>
      <Section title="May we contact?" action={writes && open && unasked && link.via && <Button size="sm" kind="quiet" busy={link.busy} onClick={link.send}>Ask {firstName(student.name)}</Button>}>
        <ul className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
          {PERMISSION_CHANNELS.map((c) => {
            const p = record.permissions[c];
            return (
              <li key={c} className={cx('flex items-center gap-1.5', !p ? 'text-soft' : !p.allowed && 'text-stop')} title={p ? `Since ${fullDate(p.at)}` : `${firstName(student.name)} was never asked about this`}>
                {!p ? <Minus size={15} aria-hidden /> : p.allowed ? <Check size={15} weight="bold" className="text-leaf" aria-hidden /> : <X size={15} weight="bold" aria-hidden />}
                {CHANNELS[c]}{!p ? <span>not asked</span> : p.allowed ? <span className="sr-only"> allowed</span> : <span>stopped</span>}
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-sm text-soft">Only {firstName(student.name)} can change these, on the private page.</p>
        {record.agreed && <details className="mt-1 text-sm"><summary className="w-fit text-leaf">What {firstName(student.name)} agreed to</summary><p className="mt-1 text-soft">“{record.agreed.text}” Ticked on {fullDate(record.agreed.at)}.</p></details>}
        {link.error && <p className="mt-1 text-sm text-stop" role="alert">{link.error.message}</p>}
      </Section>
      <Section title="Details" action={writes && open && <Button size="sm" kind="quiet" onClick={onDetails}>Correct</Button>}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-soft">Phone</dt><dd className="flex items-center gap-1.5">{record.contacts.phone ? <><LockKey size={14} className="text-soft" aria-hidden />{record.contacts.phone}</> : 'Not given'}</dd>
          <dt className="text-soft">Email</dt><dd className="flex items-center gap-1.5">{record.contacts.email ? <><LockKey size={14} className="text-soft" aria-hidden />{record.contacts.email}</> : 'Not given'}</dd>
          <dt className="text-soft">Came from</dt><dd>{sourceName(student.source)}, {fullDate(student.createdAt)}</dd>
          <dt className="text-soft">Interested in</dt><dd>{courseName(student.course)}{student.universityPref ? `. ${student.universityPref}` : ''}</dd>
          <dt className="text-soft">Enquiry by</dt><dd className={student.ledBy === 'unknown' ? 'text-due' : undefined}>{student.ledBy === 'guardian' ? 'A parent or guardian' : student.ledBy === 'self' ? 'The student, 18 or older' : 'Not asked yet. Check they are 18 or older'}</dd>
          <dt className="text-soft">Counsellor</dt><dd>{student.owner?.name ?? 'Nobody yet'}{student.cover ? `. ${firstName(student.cover.name)} covers until ${dayAndTimeIn(student.cover.until, record.now)}` : ''}{record.offer?.state === 'accepted' && <WhyThem offer={record.offer} />}</dd>
        </dl>
        {record.contacts.offered.length > 0 && <p className="mt-2 rounded-md bg-due-tint px-2.5 py-1.5 text-sm text-due">{firstName(student.name)} typed a new {listed(record.contacts.offered.map((c) => (c.kind === 'phone' ? 'number' : 'email')))} in a message. It is hidden, and unused until they confirm it on the private page.</p>}
      </Section>
    </div>
  );
}

function NextStep({ record, writes }: { record: StudentRecord; writes: boolean }) {
  const [dialog, setDialog] = useState<'set' | 'next' | 'again' | null>(null);
  const { busy, error, change } = useChange(record.student.id);
  const { step, now } = record;
  const late = !!step && step.due_at < now;
  return (
    <Section title="Next step" action={writes && step && <Button size="sm" kind="quiet" onClick={() => setDialog('set')}>Change</Button>}>
      {step ? (
        <div className={cx('rounded-md border p-3', late ? 'border-due-line bg-due-tint' : 'border-leaf-line bg-leaf-wash')}>
          <div className="flex items-start gap-2.5">
            <CalendarBlank size={20} weight="fill" className={cx('mt-px shrink-0', late ? 'text-due' : 'text-leaf')} aria-hidden />
            <div className="min-w-0">
              <b>{STEP_KINDS[step.kind]}</b>
              <div className={late ? 'text-due' : undefined}>{dayAndTime(step.due_at, now)}{late && `, overdue by ${workingTimeBetween(step.due_at, now) > 8 * HOUR ? duration(now - step.due_at) : duration(Math.max(60_000, workingTimeBetween(step.due_at, now)))}`}</div>
              {step.note && <div className="text-sm text-soft">{step.note}</div>}
              {step.missed > 0 && <div className="text-sm text-due">Missed {step.missed === 1 ? 'once' : `${step.missed} times`}</div>}
            </div>
          </div>
          {writes && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" kind="primary" busy={busy} icon={<Check size={15} weight="bold" aria-hidden />} onClick={() => void change(`/steps/${step.id}/settle`, { result: 'done' }).then((ok) => ok && setDialog('next'))}>Done</Button>
              <Button size="sm" onClick={() => setDialog('again')}>No answer</Button>
            </div>
          )}
        </div>
      ) : (
        <div className={cx('rounded-md border p-3', record.student.stage === 'closed' ? 'border-line' : 'border-due-line bg-due-tint')}>
          <p className="text-sm">{record.student.stage === 'closed' ? 'Closed. Nothing is planned.' : 'Nothing is planned, so this student could be forgotten.'}</p>
          {writes && <Button size="sm" kind="primary" className="mt-2.5" onClick={() => setDialog('set')}>Set a next step</Button>}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-stop" role="alert">{error.message}</p>}
      {dialog && <StepDialog key={dialog} record={dialog === 'next' ? { ...record, step: null } : record} again={dialog === 'again'} onClose={() => setDialog(null)} />}
    </Section>
  );
}

function ApplicationRow({ record, a, writes }: { record: StudentRecord; a: Application; writes: boolean }) {
  const [dialog, setDialog] = useState<'move' | 'ask' | null>(null);
  const { busy, error, change } = useChange(record.student.id);
  const at = APPLICATION_STAGES.indexOf(a.stage as (typeof APPLICATION_STAGES)[number]);
  const dropped = a.stage === 'dropped';
  const alreadySent = !!a.sharedAt && !!a.shareAt && a.sharedAt >= a.shareAt;
  return (
    <li className="rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className={cx('font-[600]', dropped && 'text-soft line-through')}>{a.university}</span>{a.picked && !dropped && <Tag tone="good">{firstName(record.student.name)}'s choice</Tag>}</div>
      <div className="text-sm text-soft">{a.title}, {a.session}</div>
      <div className="mt-2 flex gap-1" aria-hidden>{APPLICATION_STAGES.map((s, i) => <span key={s} className={cx('h-1.5 flex-1 rounded-full', !dropped && i <= at ? 'bg-leaf' : 'bg-line')} />)}</div>
      <div className="mt-1.5 text-sm"><b>{APPLICATION_STAGE_LABEL[a.stage]}</b>{a.evidence && <span className="text-soft">. {EVIDENCE[a.evidence]}</span>}{a.dropReason && <span className="text-soft">. {a.dropReason}</span>}</div>
      {!dropped && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-soft">Sharing details</span>
          <Tag tone={a.share === 'agreed' ? 'good' : a.share === 'declined' || a.share === 'withdrawn' ? 'stop' : a.share === 'pending' ? 'due' : 'plain'}>{alreadySent && a.share === 'agreed' ? 'Shared' : SHARE_LABEL[a.share]}</Tag>
          {a.shareFields.length > 0 && a.share !== 'not_asked' && <span className="basis-full text-soft">{listed(a.shareFields.map((f, i) => (i ? SHARE_FIELDS[f].toLowerCase() : SHARE_FIELDS[f])))}</span>}
        </div>
      )}
      {writes && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <Button size="sm" onClick={() => setDialog('move')}>Update progress</Button>
          {!dropped && (a.share === 'agreed' && !alreadySent
            ? <Button size="sm" kind="primary" busy={busy} onClick={() => void change(`/applications/${a.id}/share`, {}, `Shared with ${a.university}. A test inbox received it.`)}>Share now</Button>
            : a.share !== 'pending' && !alreadySent && <Button size="sm" onClick={() => setDialog('ask')}>Ask to share</Button>)}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-stop" role="alert">{error.message}</p>}
      {dialog === 'move' && <MoveDialog record={record} application={a} onClose={() => setDialog(null)} />}
      {dialog === 'ask' && <AskDialog record={record} application={a} onClose={() => setDialog(null)} />}
    </li>
  );
}
