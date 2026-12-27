import { ArrowRight, CheckCircle, LockKey } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import type { Channel } from '../../shared/domain.ts';
import { HOUR, istAt } from '../../shared/time.ts';
import { CHANNEL_ICON } from '../../ui/channels.tsx';
import { Button, Notice, cx, useDo } from '../../ui/kit.tsx';
import { Mark } from '../../ui/Mark.tsx';
import { openWorkspace } from '../lib/api.ts';
import type { TimelineEvent } from '../lib/types.ts';
import { DayLine, TimelineItem, dayLabel } from '../record/TimelineItem.tsx';

const ROLES = [
  ['Counsellor', 'Who needs me next, and what did we agree?'],
  ['Team lead', 'Who is stuck, and who can take them?'],
  ['Manager', 'Where do we lose students, and who tried what?'],
  ['IT approver', 'Which browsers and networks may open this?'],
] as const;
const ORDER: Channel[] = ['chat', 'call', 'email', 'visit', 'sms', 'video', 'whatsapp'];

/** The same component the product uses, fed with a few made-up lines. */
function samples(now: number): TimelineEvent[] {
  const line = (id: number, hoursAgo: number, e: Partial<TimelineEvent>): TimelineEvent => ({ id, at: now - hoursAgo * HOUR, kind: 'message', channel: null, direction: null, by: 'system', byId: null, byName: null, body: null, data: {}, actionId: null, ...e });
  return [
    line(1, 47, { channel: 'chat', direction: 'in', by: 'guest', body: 'Job kar raha hoon, Noida mein. Weekend classes chahiye.' }),
    line(2, 44, { kind: 'call', channel: 'call', direction: 'out', by: 'staff', byName: 'Priya Nair', data: { callKind: 'phone', transport: 'simulated', state: 'completed', connected: 1, seconds: 372 } }),
    line(3, 24, { kind: 'visit', channel: 'visit', direction: 'in', by: 'staff', byName: 'Priya Nair', body: 'Came with his father. Compared fees and exam centres.' }),
    line(4, 4, { channel: 'email', direction: 'out', by: 'staff', byName: 'Priya Nair', body: 'Here are the two Online MBA options we discussed, with fees and exam mode.', data: { state: 'delivered', transport: 'simulated' } }),
    line(5, 0.15, { channel: 'whatsapp', direction: 'in', by: 'guest', body: 'Kal shaam 5 baje call karna, papa bhi honge.' }),
  ];
}

export function Landing() {
  const [, go] = useLocation();
  useEffect(() => { document.title = 'EduCRM'; }, []);
  const { busy, error, run } = useDo();
  const [last] = useState(() => localStorage.getItem('last-workspace'));
  const now = useMemo(() => istAt(Date.now(), 0, 11 * 60 + 40), []);
  const start = () => run(async () => {
    const id = await openWorkspace();
    localStorage.setItem('last-workspace', id);
    go(`/w/${id}`);
  });
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="grid flex-1 lg:grid-cols-[minmax(0,11fr)_minmax(0,10fr)]">
        <section className="flex flex-col justify-between gap-10 px-6 py-7 sm:px-12 lg:px-16">
          <div className="flex items-center gap-2.5 text-lg font-[600]"><Mark /> EduCRM</div>
          <div className="max-w-[560px]">
            <h1 className="text-2xl font-[640] sm:text-3xl">Every conversation with a student, on one timeline</h1>
            <p className="mt-4 text-lg text-soft">
              For TAWG's counsellors. It opens only on registered office browsers, and it never shows a student's phone number to anyone.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button kind="primary" size="lg" busy={busy} onClick={() => void start()}>Open a test workspace {!busy && <ArrowRight size={18} aria-hidden />}</Button>
              {last && <Button size="lg" kind="quiet" onClick={() => go(`/w/${last}`)}>Return to my last one</Button>}
            </div>
            <p className="mt-3 text-sm text-soft">It fills itself with made-up students and is erased after 24 hours.</p>
            {error && <div className="mt-4"><Notice tone="stop">{error.message}</Notice></div>}
          </div>
          <dl className="grid max-w-[640px] gap-x-8 gap-y-3 border-t border-line pt-5 sm:grid-cols-2">
            {ROLES.map(([role, question]) => (
              <div key={role}>
                <dt className="font-[600]">{role}</dt>
                <dd className="text-sm text-soft">{question}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="relative hidden overflow-hidden bg-rail text-white lg:block" aria-label="Example of one student's timeline">
          <div className="absolute inset-0 flex flex-col justify-center px-10 py-8 xl:px-14">
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {ORDER.map((c) => {
                const Icon = CHANNEL_ICON[c];
                return <span key={c} className="inline-flex size-9 items-center justify-center rounded-md bg-white/8 text-rail-soft"><Icon size={19} aria-hidden /></span>;
              })}
              <span className="ml-1 text-sm text-rail-soft">Seven channels in, one line out</span>
            </div>
            <div className="rounded-xl bg-paper p-5 text-ink shadow-panel">
              <div className="mb-3 flex items-start justify-between gap-4 border-b border-line pb-3">
                <div>
                  <div className="text-lg font-[600]">Aarav Sharma</div>
                  <div className="text-sm text-soft">Online MBA · Hindi</div>
                </div>
                <div className="flex items-center gap-1.5 text-sm text-soft"><LockKey size={15} aria-hidden /> +91 ••••• ••919</div>
              </div>
              <ol className="space-y-0">
                {samples(now).map((e, i, all) => {
                  const day = dayLabel(e.at, now);
                  return [i === 0 || day !== dayLabel(all[i - 1]!.at, now) ? <DayLine key={`d${e.id}`}>{day}</DayLine> : null, <TimelineItem key={e.id} event={e} student="Aarav" now={now} last={i === all.length - 1} />];
                })}
              </ol>
            </div>
            <ul className="mt-5 grid gap-x-6 gap-y-1.5 text-sm text-rail-soft xl:grid-cols-2">
              {['Every view is logged', 'No export for anyone', 'Permission checked again at sending', 'Simulated channels say so'].map((t) => (
                <li key={t} className="flex items-center gap-2"><CheckCircle size={16} weight="fill" className="text-marigold" aria-hidden /> {t}</li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <footer className={cx('px-6 py-3 text-sm text-soft sm:px-12 lg:hidden')}>Best on a laptop. Students use a separate page made for phones.</footer>
    </div>
  );
}
