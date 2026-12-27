import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { CLOSE_REASONS, STAGE_LABEL, STAGE_MEANING, type CloseReason } from '../../shared/domain.ts';
import { clockTime, duration, fullDate } from '../../shared/time.ts';
import { Bones, Button, Empty, Notice, cx } from '../../ui/kit.tsx';
import { plural, sourceName } from '../../ui/words.ts';
import { WaitingForYes } from '../Asks.tsx';
import { useSession } from '../lib/session.tsx';
import { Tabs } from '../Tabs.tsx';
import type { BusinessView } from '../lib/types.ts';

const PERIODS = [7, 30, 90];
type View = 'lost' | 'sources' | 'room';
const share = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '0%');

/** The manager's question: where do we lose students? Counts only, never a name. */
export default function Business() {
  const { api, live } = useSession();
  const [days, setDays] = useState(30);
  const [view, setView] = useState<View>('lost');
  const { data, error, refetch, isPlaceholderData } = useQuery({ queryKey: ['business', days], queryFn: () => api.get<BusinessView>(`/business?days=${days}`), placeholderData: keepPreviousData, refetchInterval: live === 'live' ? false : 30_000 });
  if (error && !data) return <div className="p-8"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={7} className="p-8" />;

  const worst = data.funnel.toSorted((a, b) => b.left - a.left)[0];
  const headline = !data.enquiries ? 'No enquiries in this period' : worst?.left ? `Students leave most often after “${STAGE_LABEL[worst.stage]}”` : 'No student has left in this period';
  const top = data.funnel[0]?.count || 1;
  const topClose = data.closes[0]?.count || 1;
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className={cx('mx-auto max-w-[1180px] transition-opacity', isPlaceholderData && 'opacity-60')}>
        <WaitingForYes className="mb-5" />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h1 className="text-xl">{headline}</h1><p className="text-soft">{plural(data.enquiries, 'enquiry', 'enquiries')} since {fullDate(data.since)}{data.rest > 0 && `, as of ${clockTime(data.now)}`}</p></div>
          <div className="flex rounded-md border border-edge bg-white p-0.5" role="group" aria-label="Period">{PERIODS.map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={cx('min-h-8 rounded-sm px-3 text-sm', days === d ? 'bg-leaf text-white' : 'text-soft hover:text-ink')}>{d} days</button>)}</div>
        </div>

        <dl className="mt-5 grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-line [gap:1px] lg:grid-cols-4">
          <Figure label="Typical first reply" value={data.firstReply.median === null ? 'None yet' : duration(data.firstReply.median)} note="In office hours" />
          <Figure label="Not answered yet" value={String(data.firstReply.unanswered)} note={`${data.firstReply.answered} answered`} alarm={data.firstReply.unanswered > 0} />
          <Figure label="Follow-ups overdue" value={String(data.missed.overdueNow)} note={`of ${data.missed.open} planned`} alarm={data.missed.overdueNow > 0} />
          <Figure label="Messages stopped" value={String(data.stopped.consent + data.stopped.sharing)} note="Permission was withdrawn" />
        </dl>

        {data.enquiries === 0 ? <Empty title="Nothing to show yet">{days < 90 ? 'Choose a longer period, or come back after the next enquiry.' : 'The figures start with the first enquiry.'}</Empty> : (
          <div className="mt-7">
          <Tabs<View> label="Business" now={view} onPick={setView} tabs={[['lost', 'Where students leave'], ['sources', 'Which sources work'], ['room', 'Room for more']]} />
          {view === 'lost' && <div className="mt-6 grid gap-x-12 gap-y-9 lg:grid-cols-2">
            <Block title="How far students get" note={<>Everyone who reached each stage. The <span className="mx-0.5 inline-block h-2.5 w-4 rounded-r-[3px] bg-marigold align-baseline" /> part left there and went no further.</>}>
              <table className="w-full">
                <thead className="sr-only"><tr><th>Stage</th><th>Students</th><th>Left at this stage</th></tr></thead>
                <tbody>
                  {data.funnel.map((f) => {
                    const biggest = worst?.stage === f.stage && f.left > 0;
                    return (
                      <tr key={f.stage} title={STAGE_MEANING[f.stage]} className="group">
                        <th scope="row" className="w-24 py-1.5 pr-3 text-left font-normal">{STAGE_LABEL[f.stage]}</th>
                        <td className="py-1.5"><Bar part={f.count / top} value={f.count} tail={f.left / (f.count || 1)} /></td>
                        <td className={cx('w-36 py-1.5 pl-3 text-right text-sm whitespace-nowrap', biggest ? 'font-[600] text-due' : 'text-soft')}>{f.left ? `${f.left} left here${biggest ? ', the most' : ''}` : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Block>
            <Block title="Why students leave" note="The reason a counsellor chose when closing.">
              {data.closes.length ? (
                <table className="w-full"><thead className="sr-only"><tr><th>Reason</th><th>Students</th></tr></thead><tbody>{data.closes.filter((c) => c.reason !== 'classes_started').map((c) => <tr key={c.reason}><th scope="row" className="w-[46%] py-1.5 pr-3 text-left font-normal">{CLOSE_REASONS[c.reason as CloseReason] ?? c.reason}</th><td className="py-1.5"><Bar part={c.count / topClose} value={c.count} /></td></tr>)}</tbody></table>
              ) : <p className="text-soft">Nobody has been closed in this period.</p>}
            </Block>
          </div>}
          {view === 'sources' && <div className="mt-6 max-w-[760px]">
            <Block title="Which sources bring students who enrol">
              <table className="w-full">
                <thead><tr className="border-b border-edge text-sm text-soft"><th className="py-1.5 text-left font-normal">Source</th><th className="py-1.5 text-right font-normal">Enquiries</th><th className="py-1.5 text-right font-normal">Counselled</th><th className="py-1.5 text-right font-normal">Enrolled</th><th className="w-36 py-1.5 pl-6 text-left font-normal">Share enrolled</th></tr></thead>
                <tbody>{data.sources.map(({ source, line }) => <tr key={source} className="border-b border-line"><th scope="row" className="py-2 text-left font-normal">{sourceName(source)}</th><td className="py-2 text-right">{line[0]}</td><td className="py-2 text-right">{line[2]}</td><td className="py-2 text-right">{line[4]}</td><td className="py-2 pl-6"><Meter part={(line[4] ?? 0) / (line[0] || 1)} text={share(line[4] ?? 0, line[0] ?? 0)} /></td></tr>)}</tbody>
              </table>
            </Block>
          </div>}
          {view === 'room' && <div className="mt-6 max-w-[760px]">
            <Block title="Room for more students" note="Open students, and how many the counsellors on each team can look after.">
              <table className="w-full"><thead className="sr-only"><tr><th>Team</th><th>Places in use</th></tr></thead><tbody>{data.teams.map((t) => <tr key={t.name}><th scope="row" className="w-[46%] py-2 pr-3 text-left font-normal">{t.name}</th><td className="py-2"><Meter part={t.places ? t.open / t.places : 0} text={`${t.open} of ${t.places}`} /></td></tr>)}</tbody></table>
            </Block>
          </div>}
          </div>
        )}
        <p className="mt-9 text-sm text-soft">There are no names here. Opening a student's record is for counsellors and team leads.</p>
      </div>
    </div>
  );
}

function Block({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return <section><h2 className="text-lg">{title}</h2>{note && <p className="text-sm text-soft">{note}</p>}<div className="mt-3">{children}</div></section>;
}
function Figure({ label, value, note, alarm }: { label: string; value: string; note: string; alarm?: boolean }) {
  return <div className="bg-white px-4 py-3.5"><dt className="text-sm text-soft">{label}</dt><dd className={cx('mt-0.5 text-xl font-[600] [font-variant-numeric:proportional-nums]', alarm && 'text-due')}>{value}</dd><dd className="text-sm text-soft">{note}</dd></div>;
}
/** The value sits at the tip, so no axis is needed. `tail` is the share of the bar that went no further. */
function Bar({ part, value, tail = 0 }: { part: number; value: number; tail?: number }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-[18px] gap-0.5 overflow-hidden rounded-r-[4px] transition-[width]" style={{ width: `calc((100% - 44px) * ${part})`, minWidth: value ? 3 : 0 }}>
        <span className="min-w-0 bg-leaf transition-colors group-hover:bg-leaf-dark" style={{ flexGrow: 1 - tail }} />
        {tail > 0 && <span className="min-w-0 bg-marigold" style={{ flexGrow: tail }} />}
      </span>
      <b>{value}</b>
    </span>
  );
}
function Meter({ part, text }: { part: number; text: string }) {
  return <span className="flex items-center gap-2.5"><span className="h-2 flex-1 overflow-hidden rounded-full bg-leaf-tint" aria-hidden><span className="block h-full rounded-full bg-leaf" style={{ width: `${Math.min(100, part * 100)}%` }} /></span><span className="min-w-12 text-right text-sm">{text}</span></span>;
}
