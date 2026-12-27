import { Plus, Tray } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { LANGUAGES } from '../../shared/domain.ts';
import { dayAndTime, duration } from '../../shared/time.ts';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Empty, Notice, cx } from '../../ui/kit.tsx';
import { courseName, firstName, listed, plural, sourceName } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { EnquiriesView, Enquiry } from '../lib/types.ts';
import { DeskDialog } from './Today.tsx';

/** Enough to see what is new, without a wall of rows. */
const FEW = 7;

/** The lead's question about new enquiries: where do they come from, who got each one, and was it fair and fast? */
export default function Enquiries() {
  const { api, base, live } = useSession();
  const [, go] = useLocation();
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const { data, error, refetch } = useQuery({ queryKey: ['enquiries'], queryFn: () => api.get<EnquiriesView>('/enquiries'), refetchInterval: live === 'live' ? false : 15_000 });
  const now = useOfficeNow(1000 * (data?.enquiries.some((e) => e.state === 'offered') ? 1 : 15));
  if (error && !data) return <div className="p-8"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={7} className="p-8" />;
  const from = new Map<string, number>();
  for (const e of data.enquiries) from.set(e.source, (from.get(e.source) ?? 0) + 1);
  const sources = [...from].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${sourceName(s)} ${n}`);
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto max-w-[1180px]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-[720px]">
            <h1 className="text-xl">{plural(data.enquiries.length, 'new enquiry', 'new enquiries')} in seven days</h1>
            {sources.length > 0 && <p className="text-soft">Came from {listed(sources)}.</p>}
          </div>
          <Button icon={<Plus size={16} aria-hidden />} onClick={() => setAdding(true)}>New enquiry</Button>
        </div>
        {data.enquiries.length === 0 ? <Empty icon={<Tray size={32} />} title="No enquiries this week">They arrive from the website, the front desk, WhatsApp, SMS and email, and are given out by themselves.</Empty> : (
          <table className="mt-4 w-full border-collapse">
            <thead><tr className="border-b border-edge text-left text-sm text-soft"><th className="py-2 pr-3 font-normal">Student</th><th className="py-2 pr-3 font-normal max-md:hidden">Came in</th><th className="py-2 pr-3 font-normal">Given to, and why</th><th className="py-2 text-right font-normal max-lg:hidden">First reply</th></tr></thead>
            <tbody>
              {data.enquiries.slice(0, all ? undefined : FEW).map((e) => (
                <tr key={e.id} className="cursor-pointer border-b border-line align-top transition-colors hover:bg-white" onClick={() => go(`${base}/students/${e.id}`)}>
                  <td className="py-2.5 pr-3"><button type="button" className="text-left font-[600]" onClick={(click) => { click.stopPropagation(); go(`${base}/students/${e.id}`); }}>{e.name}</button><div className="text-sm text-soft">{courseName(e.course)}, {LANGUAGES[e.language]}</div></td>
                  <td className="py-2.5 pr-3 max-md:hidden">{sourceName(e.source)}<div className="text-sm text-soft">{dayAndTime(e.at, now)}</div></td>
                  <td className="py-2.5 pr-3"><Given e={e} now={now} /></td>
                  <td className="py-2.5 text-right max-lg:hidden">{e.reply !== null ? <>after {duration(e.reply)}</> : e.open ? <span className="text-due">Not yet</span> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data.enquiries.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
            {data.enquiries.length > FEW && <Button size="sm" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${data.enquiries.length}`}</Button>}
            <p className="min-w-0 flex-1 basis-80 text-sm text-soft">Each one is offered at once to somebody on shift who speaks the student's language and has the most room. After five minutes it goes to the next person.</p>
          </div>
        )}
      </div>
      {adding && <DeskDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

function Given({ e, now }: { e: Enquiry; now: number }) {
  const left = Math.max(0, (e.until ?? now) - now);
  const tried = e.tries ? `. ${plural(e.tries, 'person', 'people')} did not answer in time` : '';
  if (e.state === 'nobody') return <><b className="text-due">Nobody yet</b><div className="text-sm text-soft">{e.why ?? `Nobody was free${tried}`}</div></>;
  return (
    <>
      <span className="font-[560]">{e.owner}</span>
      {e.state === 'offered' ? <span className="text-due"> has {Math.floor(left / 60_000)}:{String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')} to accept</span> : e.accepted !== null && <span className={cx('text-soft')}>, accepted {e.accepted < 60_000 ? 'within a minute' : `after ${duration(e.accepted)}`}</span>}
      <div className="text-sm text-soft">{e.why ?? `Moved to ${firstName(e.owner ?? '')} by hand`}{tried}</div>
    </>
  );
}
