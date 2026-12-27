import { HourglassMedium } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { APPLICATION_STAGE_LABEL, BUDGETS, CHANNELS, LANGUAGES, PERMISSION_CHANNELS, type Budget } from '../../shared/domain.ts';
import { dayAndTimeIn, duration, fullDate, workingTimeBetween } from '../../shared/time.ts';
import { channelWord, courseName, firstName, listed, sourceName, talkTime } from '../../ui/words.ts';
import type { StudentRecord, TimelineEvent } from '../lib/types.ts';

/** The form's answer for somebody without a university in mind. */
const UNDECIDED = 'Help me decide';
/** The student was there: they wrote, came by, or talked. Our own unanswered messages don't count. */
const met = (e: TimelineEvent) => (e.kind === 'message' && e.direction === 'in') || (e.kind === 'call' && e.data.state === 'completed') || e.kind === 'visit' || e.kind === 'enquiry';
function meeting(e: TimelineEvent, name: string): string {
  if (e.kind === 'enquiry') return `Enquiry, ${sourceName(e.data.source ?? 'website')}`;
  if (e.kind === 'visit') return 'Office visit';
  if (e.kind === 'call') return `${e.data.callKind === 'video' ? 'Video call' : 'Call'}, ${talkTime(e.data.seconds ?? 0)}`;
  return `${name} wrote ${e.channel === 'sms' || e.channel === 'email' ? 'by' : 'on'} ${channelWord(e.channel ?? 'chat')}`;
}

/** What waits on us, most urgent first. Late follow-ups stand in the next step, right below. */
function waiting(record: StudentRecord): string[] {
  const { student, now } = record;
  const name = firstName(student.name);
  if (student.stage === 'closed') return [];
  return [
    student.waitingSince && `${name} waits for a reply, ${duration(Math.max(60_000, workingTimeBetween(student.waitingSince, now)))}`,
    ...record.applications.filter((a) => a.stage !== 'dropped' && a.share === 'agreed' && !(a.sharedAt && a.shareAt && a.sharedAt >= a.shareAt)).map((a) => `${name} agreed. Share the details with ${a.university}`),
    student.ledBy === 'unknown' && `Ask if ${name} is 18 or older`,
  ].filter((line): line is string => !!line);
}

/**
 * What a colleague needs before the first word. Every line is a field somebody recorded, or follows from the
 * timeline by a fixed rule. Nothing is guessed, and what nobody recorded is left out.
 */
export function Glance({ record, onSource }: { record: StudentRecord; onSource: (event: number) => void }) {
  const { student, outcome, now } = record;
  const name = firstName(student.name);
  const link = (find: (e: TimelineEvent) => boolean, text: ReactNode, what: string) => {
    const from = record.timeline.findLast(find);
    return from ? <button type="button" className="text-left text-leaf-dark underline decoration-leaf-line underline-offset-2 hover:decoration-leaf" title={`Show ${what} on the timeline`} onClick={() => onSource(from.id)}>{text}</button> : text;
  };
  const last = record.timeline.findLast(met);
  const list = record.applications.filter((a) => a.stage !== 'dropped');
  const may = (allowed: boolean) => listed(PERMISSION_CHANNELS.filter((c) => record.permissions[c] && record.permissions[c].allowed === allowed).map((c) => (c === 'email' ? 'email' : c === 'call' ? 'calls' : CHANNELS[c])));
  const open = waiting(record);
  const facts: Array<[string, ReactNode]> = [
    ['Wants', <>{courseName(outcome?.course ?? student.course)}{outcome && outcome.session !== 'Not decided' && `, ${outcome.session}`}{student.universityPref && student.universityPref !== UNDECIDED && `. Asked about ${student.universityPref}`}</>],
    ...(outcome && outcome.budget !== 'unknown' ? [['Budget', BUDGETS[outcome.budget as Budget]] as [string, ReactNode]] : []),
    ['Speaks', LANGUAGES[student.language]],
    ...(student.ledBy === 'guardian' ? [['Asked by', 'A parent or guardian'] as [string, ReactNode]] : []),
    ...(list.length ? [['Shortlist', <ul key="list">{list.slice(0, 3).map((a) => <li key={a.id}>{link((e) => e.kind === 'application' && e.data.university === a.university, a.university, `the last step with ${a.university}`)}<span className="block text-soft">{APPLICATION_STAGE_LABEL[a.stage]}</span></li>)}{list.length > 3 && <li>and {list.length - 3} more</li>}</ul>] as [string, ReactNode]] : []),
    ...(last ? [['Last contact', <>{link(met, meeting(last, name), 'it')}<span className="block text-soft">{dayAndTimeIn(last.at, now)}</span></>] as [string, ReactNode]] : []),
    ['Allows', <>{may(true).replace(/^c/, 'C').replace(/^e/, 'E') || 'Nothing yet'}{may(false) && <span className="block text-stop">Not {may(false)}</span>}</>],
  ];
  return (
    <>
      {open.length > 0 && (
        <ul className="mb-2.5 space-y-1 rounded-md bg-due-tint px-3 py-2 text-sm font-[560] text-due" aria-label="Waits on us">
          {open.map((line) => <li key={line} className="flex items-start gap-1.5"><HourglassMedium size={15} weight="fill" className="mt-[2px] shrink-0" aria-hidden />{line}</li>)}
        </ul>
      )}
      {outcome ? (
        <div className="mb-2.5">
          <p className="line-clamp-4" title={outcome.summary}>{outcome.summary}</p>
          <p className="text-sm text-soft">{link((e) => e.kind === 'outcome', <>{firstName(outcome.by_name)}, {fullDate(outcome.created_at)}</>, 'the counselling outcome')}</p>
        </div>
      ) : <p className="mb-2.5 text-sm text-soft">Not counselled yet.</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">{facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-soft">{label}</dt><dd className="min-w-0">{value}</dd></div>)}</dl>
    </>
  );
}
