import {
  CalendarCheck, CalendarX, ChatText, Check, Checks, CircleNotch, Clock, Flag, HandPalm, IdentificationCard, NotePencil, Prohibit, Question, ShareNetwork, ShieldCheck, ShieldSlash, Student, UserPlus, UserSwitch, UsersThree, XCircle, type Icon,
} from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import {
  APPLICATION_STAGE_LABEL, BUDGETS, CHANNELS, CLOSE_REASONS, SEND_LABEL, SHARE_FIELDS, STAGE_LABEL, STEP_KINDS,
  type ApplicationStage, type Budget, type Channel, type CloseReason, type PermissionChannel, type SendState, type ShareField, type Stage, type StepKind, type Transport,
} from '../../shared/domain.ts';
import { DAY, clockTime, dayAndTime, dayAndTimeIn, fullDate } from '../../shared/time.ts';
import { CHANNEL_ICON, TransportTag } from '../../ui/channels.tsx';
import { Button, Tag, cx, rupees } from '../../ui/kit.tsx';
import { channelVia, channelWord, courseName, firstName, listed, sourceName, talkTime } from '../../ui/words.ts';
import type { TimelineEvent } from '../lib/types.ts';

const STATE_ICON: Record<SendState, Icon> = { queued: Clock, held: HandPalm, sending: CircleNotch, accepted: Check, delivered: Checks, failed: XCircle, unknown: Question, blocked: Prohibit, cancelled: XCircle, saved: Check, seen: Checks };
const STATE_LOOK: Partial<Record<SendState, string>> = { delivered: 'text-leaf', seen: 'text-leaf', failed: 'text-stop', blocked: 'text-stop', unknown: 'text-due', held: 'text-due', queued: 'text-due' };

export interface MessageTools {
  cancel: (actionId: string) => void;
  release: (actionId: string) => void;
  busy: boolean;
}
interface Props {
  event: TimelineEvent;
  /** The student's first name. */
  student: string;
  now: number;
  last: boolean;
  tools?: MessageTools | undefined;
}

/** One entry on the student's line. Conversations stand out; everything else is a quiet single row. */
export function TimelineItem({ event: e, student, now, last, tools }: Props) {
  const talk = talking(e, student, now, tools);
  const quiet = talk ? null : describe(e, student, now);
  const TalkIcon = e.channel ? CHANNEL_ICON[e.channel] : NotePencil;
  const fromStudent = e.direction === 'in' && e.by !== 'staff';
  return (
    <li id={`event-${e.id}`} tabIndex={-1} className="group relative grid grid-cols-[32px_minmax(0,1fr)] gap-x-3 rounded-md" data-kind={e.kind} data-channel={e.channel ?? undefined}>
      {!last && <span className="absolute top-3 -bottom-2 left-[15.5px] w-px bg-edge" aria-hidden />}
      {talk ? (
        <>
          <span className={cx('relative z-10 flex size-8 items-center justify-center rounded-full border', fromStudent ? 'border-leaf bg-leaf text-white' : 'border-edge bg-white text-leaf')}>
            <TalkIcon size={17} weight={fromStudent ? 'fill' : 'regular'} aria-hidden />
          </span>
          <div className="min-w-0 pb-4">
            <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-0.5">
              <b>{talk.title}</b>
              {e.channel && <span className="text-sm text-soft">{talk.channel ?? CHANNELS[e.channel]}</span>}
              {talk.tag}
              <time className="ml-auto text-sm whitespace-nowrap text-soft" dateTime={new Date(e.at).toISOString()}>{clockTime(e.at)}</time>
            </div>
            {talk.body}
          </div>
        </>
      ) : (
        quiet && (
          <>
            <span className="relative z-10 flex h-6 items-center justify-center" aria-hidden>
              <span className={cx('flex size-6 items-center justify-center rounded-full bg-paper', quiet.tone === 'stop' ? 'text-stop' : quiet.tone === 'good' ? 'text-leaf' : 'text-faint')}><quiet.icon size={15} weight={quiet.tone ? 'fill' : 'regular'} /></span>
            </span>
            <div className="flex min-w-0 items-start gap-2 pb-3 text-sm leading-6 text-soft">
              <div className="min-w-0">{quiet.text}{quiet.more && <div className="text-ink">{quiet.more}</div>}</div>
              <time className="ml-auto whitespace-nowrap" dateTime={new Date(e.at).toISOString()}>{clockTime(e.at)}</time>
            </div>
          </>
        )
      )}
    </li>
  );
}

/** Choices made one after the other on the same day read as one entry. */
export function rowsOf(events: TimelineEvent[], now: number): TimelineEvent[][] {
  const rows: TimelineEvent[][] = [];
  for (const e of events) {
    const last = rows.at(-1)?.[0];
    if (last?.kind === 'permission' && e.kind === 'permission' && dayLabel(last.at, now) === dayLabel(e.at, now)) rows.at(-1)!.push(e);
    else rows.push([e]);
  }
  return rows;
}
/** What holds after the last choice, in one row. Every single choice stays inside it, with its time and how it was made. */
export function ChoicesItem({ events, student, now, last }: Omit<Props, 'event' | 'tools'> & { events: TimelineEvent[] }) {
  const after = new Map(events.map((e) => [e.data.channel as PermissionChannel, e.data.state as string]));
  const channels = (stopped: boolean) => listed([...after].filter(([, state]) => (state === 'withdrawn') === stopped).map(([c]) => channelWord(c) ?? c));
  const [allowed, stopped] = [channels(false), channels(true)];
  const Shield = stopped ? ShieldSlash : ShieldCheck;
  return (
    <li className="group relative grid grid-cols-[32px_minmax(0,1fr)] gap-x-3" data-kind="choices">
      {!last && <span className="absolute top-3 -bottom-2 left-[15.5px] w-px bg-edge" aria-hidden />}
      <span className="relative z-10 flex h-6 items-center justify-center" aria-hidden><span className={cx('flex size-6 items-center justify-center rounded-full bg-paper', stopped ? 'text-stop' : 'text-leaf')}><Shield size={15} weight="fill" /></span></span>
      <div className="min-w-0 pb-3 text-sm leading-6 text-soft">
        <div className="flex items-start gap-2">
          <div className="min-w-0">{student} {allowed && <span className="font-[560] text-ink">allowed {allowed}</span>}{allowed && stopped && ' and '}{stopped && <span className="font-[560] text-ink">stopped {stopped}</span>}</div>
          <time className="ml-auto whitespace-nowrap" dateTime={new Date(events.at(-1)!.at).toISOString()}>{clockTime(events.at(-1)!.at)}</time>
        </div>
        <details>
          <summary className="w-fit text-leaf">{events.length === 2 ? 'Both' : `All ${events.length}`} choices, one by one</summary>
          <ol className="mt-1 space-y-0.5 border-l-2 border-line pl-3">
            {events.map((e) => <li key={e.id} className="flex items-start gap-2"><div className="min-w-0">{describe(e, student, now).text}</div><time className="ml-auto whitespace-nowrap" dateTime={new Date(e.at).toISOString()}>{clockTime(e.at)}</time></li>)}
          </ol>
        </details>
      </div>
    </li>
  );
}

const Words = ({ mine, children }: { mine: boolean; children: ReactNode }) => (
  <div className={cx('w-fit max-w-[62ch] rounded-md px-3.5 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]', mine ? 'bg-leaf-tint' : 'border border-line bg-white')}>{children}</div>
);

// ── Things somebody said or did with the student ──────────────────────────────

function talking(e: TimelineEvent, student: string, now: number, tools?: MessageTools): { title: string; channel?: string; tag?: ReactNode; body: ReactNode } | null {
  const d = e.data;
  const who = e.by === 'staff' ? firstName(e.byName ?? 'Staff') : student;
  if (e.kind === 'message') {
    const mine = e.direction === 'out';
    return { title: mine ? who : student, tag: mine && d.transport && d.transport !== 'live' ? <TransportTag transport={d.transport as Transport} /> : undefined, body: <><Words mine={mine}>{e.body?.replace('{link}', '(private link, hidden from staff)')}</Words>{mine && <SendLine e={e} now={now} tools={tools} />}</> };
  }
  if (e.kind === 'enquiry' || (e.kind === 'visit' && e.by !== 'staff')) {
    const facts = [d.asked ? `Asked about “${d.asked}”` : courseName(d.course ?? ''), d.language, d.university].filter(Boolean);
    return {
      title: d.source === 'walk_in' ? 'Walk-in at the front desk' : 'New enquiry', channel: `from ${sourceName(d.source ?? 'website')}`,
      body: <Words mine={false}>{facts.join(', ')}{d.ledBy === 'guardian' ? '. Filled in by a parent or guardian.' : ''}</Words>,
    };
  }
  if (e.kind === 'visit') return { title: 'Office visit', channel: `written down by ${who}`, body: <Words mine={false}>{e.body}</Words> };
  if (e.kind === 'call') {
    const name = d.callKind === 'video' ? 'Video call' : d.callKind === 'voice' ? 'Voice call' : 'Phone call';
    const result = ({ ringing: 'Ringing', answered: 'Connecting', connected: 'On the call now', completed: `Talked for ${talkTime(d.seconds ?? 0)}`, missed: 'No answer', declined: `${student} declined`, failed: 'Could not connect', cancelled: 'Cancelled before an answer', unreported: 'Waiting for the phone line to report' } as Record<string, string>)[d.state] ?? d.state;
    const bad = d.state === 'missed' || d.state === 'failed' || d.state === 'declined';
    return { title: name, channel: `by ${who}`, tag: d.transport && d.transport !== 'live' ? <TransportTag transport={d.transport as Transport} /> : undefined, body: <p className={cx('w-fit rounded-md px-3.5 py-2', bad ? 'bg-due-tint text-due' : 'bg-leaf-tint')}>{result}</p> };
  }
  if (e.kind === 'card')
    return {
      title: who, channel: 'sent programmes to compare',
      body: (
        <div className="w-fit max-w-full rounded-md bg-leaf-tint px-3.5 py-2">
          <table className="text-sm">
            <tbody>
              {(d.programmes as Array<{ id: string; university: string; title: string; fee: number; session: string }>).map((p) => (
                <tr key={p.id}><td className="py-1 pr-5 font-[560]">{p.university}</td><td className="py-1 pr-5">{p.title}</td><td className="py-1 pr-5 text-right">{rupees(p.fee)}</td><td className="py-1">{p.session}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ),
    };
  if (e.kind === 'application' && e.direction === 'in') return { title: student, body: <Words mine={false}>I want <b>{d.university}</b>, {d.title}</Words> };
  if (e.kind === 'outcome')
    return {
      title: 'Counselling outcome', channel: `saved by ${who}`,
      body: (
        <div className="max-w-[62ch] rounded-md border border-leaf-line bg-white px-3.5 py-2.5">
          <p className="whitespace-pre-wrap">{e.body}</p>
          <p className="mt-1 text-sm text-soft">{[courseName(d.course), BUDGETS[d.budget as Budget], d.session].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    };
  if (e.kind === 'note' && e.by === 'staff')
    return { title: 'Note', channel: `by ${who}, only staff see it`, body: <div className="max-w-[62ch] rounded-md border border-dashed border-edge px-3.5 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]">{e.body}</div> };
  return null;
}

function SendLine({ e, now, tools }: { e: TimelineEvent; now: number; tools?: MessageTools | undefined }) {
  const state = (e.data.state ?? 'saved') as SendState;
  const StateIcon = STATE_ICON[state];
  const scheduled = state === 'queued' && e.data.dueAt > now;
  return (
    <div className={cx('mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm', STATE_LOOK[state] ?? 'text-soft')} data-state={state}>
      <span className="inline-flex items-center gap-1">
        <StateIcon size={15} weight={state === 'blocked' ? 'fill' : 'bold'} className={state === 'sending' ? 'animate-spin' : undefined} aria-hidden />
        {scheduled ? `Goes out ${dayAndTimeIn(e.data.dueAt, now)}` : state === 'queued' ? 'Sending' : SEND_LABEL[state]}
        {e.data.reason && `: ${e.data.reason}`}
      </span>
      {state === 'blocked' && <span className="text-soft">Nothing was sent, and the contact was never read.</span>}
      {tools && e.actionId && (scheduled || state === 'held') && (
        <span className="flex gap-1">
          {state === 'held' && <Button size="sm" kind="plain" disabled={tools.busy} onClick={() => tools.release(e.actionId!)}>Send it</Button>}
          <Button size="sm" kind="quiet" disabled={tools.busy} onClick={() => tools.cancel(e.actionId!)}>Cancel message</Button>
        </span>
      )}
    </div>
  );
}

// ── Everything else: one quiet row ────────────────────────────────────────────

function describe(e: TimelineEvent, student: string, now: number): { icon: Icon; text: ReactNode; more?: ReactNode; tone?: 'good' | 'stop' } {
  const d = e.data;
  const who = e.by === 'staff' ? firstName(e.byName ?? 'Staff') : e.by === 'guest' ? student : 'EduCRM';
  const strong = (t: ReactNode) => <span className="font-[560] text-ink">{t}</span>;
  switch (e.kind) {
    case 'first':
      return { icon: UserPlus, tone: 'good', text: <>{strong('New person')}. They wrote first, so we may answer {channelVia(e.channel ?? 'whatsapp')}. Everything else stays off until they allow it</> };
    case 'join':
      return d.same ? { icon: UsersThree, tone: 'good', text: <>{who} {strong('joined a newer enquiry')} from the same phone number into this record</> } : { icon: UsersThree, text: <>{who} checked: a different person with the same phone number</> };
    case 'details':
      return { icon: IdentificationCard, text: <>{who} corrected {listed((d.changes as Array<{ field: string }>).map((c) => c.field))}</>, more: (d.changes as Array<{ field: string; from: string; to: string }>).map((c) => <div key={c.field}>{c.to} <span className="text-soft">instead of {c.from}</span></div>) };
    case 'assign':
      if (d.accepted) return { icon: UserSwitch, text: <>{who} accepted this student</> };
      if (d.cover) return { icon: UserSwitch, text: <>{strong(d.coverName)} covers for {firstName(d.ownerName ?? '')} until {dayAndTimeIn(d.until, now)}</> };
      if (d.from !== undefined) return { icon: UserSwitch, text: <>{who} moved {student} {d.fromName ? <>from {firstName(d.fromName)} </> : ''}to {strong(d.toName)}{d.held ? `. ${d.held} scheduled ${d.held === 1 ? 'message' : 'messages'} held for review` : ''}</>, more: e.body };
      if (!d.to) return { icon: UserSwitch, text: <>Waiting for a counsellor. {d.summary}</> };
      return { icon: UserSwitch, text: <>Given to {strong(d.toName)}. {d.summary}</> };
    case 'stage':
      if (d.to === 'closed') return { icon: Flag, text: <>{who} closed this student: {strong(CLOSE_REASONS[d.reason as CloseReason] ?? d.reason)}{d.stopped ? `. ${d.stopped} scheduled ${d.stopped === 1 ? 'message' : 'messages'} cancelled` : ''}</> };
      return { icon: Flag, tone: 'good', text: <>{strong(STAGE_LABEL[d.to as Stage])}. {d.because}</> };
    case 'step': {
      const kind = STEP_KINDS[d.step as StepKind] ?? 'Next step';
      if (d.state === 'done') return { icon: CalendarCheck, tone: 'good', text: <>{who} finished: {strong(kind)}</> };
      if (d.state === 'missed') return { icon: CalendarX, text: <>{strong(`${kind} missed`)}{d.missed > 1 ? ` ${d.missed} times` : ''}. Trying again {dayAndTimeIn(d.dueAt, now)}</> };
      if (d.state === 'cancelled') return { icon: CalendarX, text: d.why === 'no_calls' ? <>{strong('The planned call was cancelled')}, because {student} stopped calls</> : <>{who} cancelled: {kind}</> };
      return {
        icon: CalendarCheck, text: <>Next step: {strong(kind)}, {dayAndTimeIn(d.dueAt, now)}{e.body ? `. ${e.body}` : ''}</>,
        ...(d.was ? { more: <span className="text-soft">Replaced {STEP_KINDS[d.was.step as StepKind] ?? 'the next step'}, {dayAndTimeIn(d.was.dueAt, now)}{d.was.note ? `. ${d.was.note}` : ''}</span> } : {}),
      };
    }
    case 'permission': {
      const channel = channelWord(d.channel as PermissionChannel) ?? d.channel;
      const how = d.source === 'stop_message' ? ' by replying STOP' : d.source === 'joined_record' ? ' on the newer enquiry' : d.source === 'student_message' ? `. ${who} recorded it from a message` : ' on the private page';
      return d.state === 'withdrawn' ? { icon: ShieldSlash, tone: 'stop', text: <>{student} {strong(`stopped ${channel}`)}{how}</> } : { icon: ShieldCheck, tone: 'good', text: <>{student} {strong(`allowed ${channel}`)}{how}</> };
    }
    case 'share': {
      const fields = listed(((d.fields ?? []) as ShareField[]).map((f) => SHARE_FIELDS[f].toLowerCase()));
      if (d.state === 'pending') return { icon: ShareNetwork, text: <>{who} asked {student} to share {fields} with {strong(d.university)}</> };
      if (d.state === 'agreed') return { icon: ShieldCheck, tone: 'good', text: <>{student} {strong('agreed')} to share {fields} with {d.university}</> };
      if (d.state === 'declined') return { icon: ShieldSlash, tone: 'stop', text: <>{student} {strong('declined')} to share details with {d.university}</> };
      if (d.state === 'withdrawn') return { icon: ShieldSlash, tone: 'stop', text: <>{student} {strong('withdrew permission')} to share with {d.university}</> };
      if (d.state === 'follow_up') return { icon: Prohibit, tone: 'stop', text: <>Details had already gone to {d.university}. {strong('Tell them permission was withdrawn.')}</> };
      return { icon: ShareNetwork, tone: 'good', text: <>{who} shared {fields} with {strong(d.university)}. Received by a test inbox</> };
    }
    case 'programme':
      if (d.lost) return { icon: Prohibit, tone: 'stop', text: <>{strong(d.university)}: {d.title} is {strong('not on the approval list')}, says {who}. Talk to {student} about it</> };
      return { icon: Student, text: <>{strong(d.university)}: the fee for {d.title} is now {strong(rupees(d.fee[1]))}, it was {rupees(d.fee[0])}. Changed by {who}</> };
    case 'application': {
      const to = APPLICATION_STAGE_LABEL[d.to as ApplicationStage];
      return { icon: Student, tone: d.to === 'dropped' ? undefined : 'good', text: <>{strong(d.university)}: {to}{d.evidence ? `. ${d.evidence}` : ''}{d.reason ? `. ${d.reason}` : ''}</> } as ReturnType<typeof describe>;
    }
    default:
      return { icon: e.kind === 'note' ? NotePencil : ChatText, text: e.body ?? '' };
  }
}

/** Splits the line into days, newest at the bottom. */
export const DayLine = ({ children }: { children: ReactNode }) => (
  <li className="my-2 flex items-center gap-3 text-sm text-soft first:mt-0"><span className="font-[560]">{children}</span><span className="h-px flex-1 bg-line" aria-hidden /></li>
);
export function dayLabel(at: number, now: number): string {
  const time = dayAndTime(at, now);
  const name = time.slice(0, time.lastIndexOf(','));
  return now - at > 300 * DAY ? fullDate(at) : name;
}
export const channelsIn = (events: TimelineEvent[]) => {
  const count = new Map<Channel, number>();
  for (const e of events) if (e.channel && (e.kind === 'message' || e.kind === 'call' || e.kind === 'visit' || e.kind === 'enquiry' || e.kind === 'card' || e.kind === 'application')) count.set(e.channel, (count.get(e.channel) ?? 0) + 1);
  return count;
};
export const StateTag = ({ state }: { state: SendState }) => <Tag tone={state === 'blocked' || state === 'failed' ? 'stop' : state === 'held' || state === 'unknown' ? 'due' : 'plain'}>{SEND_LABEL[state]}</Tag>;
