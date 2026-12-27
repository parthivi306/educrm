import { ArrowRight, CaretRight, Compass, HandWaving, LinkSimple, MagnifyingGlass, Plus, UsersFour } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { CHANNELS, STEP_KINDS, WAIT_TARGET_MINUTES } from '../../shared/domain.ts';
import { MINUTE, clockTime, dayName, duration, fullDate, istParts, workingTimeBetween } from '../../shared/time.ts';
import { CHANNEL_ICON } from '../../ui/channels.tsx';
import { officeNow, useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Dialog, Notice, cx, useDo, useToast } from '../../ui/kit.tsx';
import { Qr } from '../../ui/Qr.tsx';
import { channelVia, courseName, firstName, listed, plural } from '../../ui/words.ts';
import { useGuide } from '../lib/guide.ts';
import { useSession } from '../lib/session.tsx';
import type { Bucket, Review, Today as TodayData, TodayPerson } from '../lib/types.ts';
import { Record } from '../record/Record.tsx';

const GROUPS: Array<{ bucket: Bucket; title: string }> = [
  { bucket: 'offer', title: 'New for you' },
  { bucket: 'waiting', title: 'Waiting for a reply' },
  { bucket: 'overdue', title: 'Overdue' },
  { bucket: 'today', title: 'Due today' },
  { bucket: 'none', title: 'No next step' },
  { bucket: 'later', title: 'Later' },
];

/** Nothing arrives when a promise simply becomes late. So the list is read again at that moment, and otherwise rests. */
const untilNextChange = (data?: TodayData) => {
  const next = Math.min(...(data?.people ?? []).flatMap((p) => [p.due, p.offerExpires]).filter((at): at is number => at !== null && at > data!.now));
  return Math.min(300_000, Math.max(2_000, next - officeNow() + 500));
};

/** The counsellor's question: who needs me next? The list is already in that order. */
export function Today({ id }: { id?: string }) {
  const { api, base, live } = useSession();
  const [, go] = useLocation();
  const { data, error, refetch } = useQuery({ queryKey: ['today'], queryFn: () => api.get<TodayData>('/today'), refetchInterval: (query) => (live === 'live' ? untilNextChange(query.state.data) : 15_000) });
  const needed = data?.people.filter((p) => p.bucket === 'offer' || p.bucket === 'waiting').length;
  useEffect(() => { document.title = `${needed ? `(${needed}) ` : ''}Today · EduCRM`; }, [needed]);
  const now = useOfficeNow(1000 * (data?.people.some((p) => p.bucket === 'offer') ? 1 : 10));
  const [find, setFind] = useState('');
  const [desk, setDesk] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const toast = useToast();

  const people = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (data?.people ?? []).filter((p) => !q || p.name.toLowerCase().includes(q));
  }, [data, find]);
  const open = (person: string) => go(`${base}/today/${person}`);

  // A new student announces itself once, wherever the counsellor is looking.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const offers = data.people.filter((p) => p.bucket === 'offer');
    if (seen.current) for (const p of offers) if (!seen.current.has(p.id)) toast(`${p.name} is new for you. ${courseName(p.course)}.`, 'plain');
    seen.current = new Set(offers.map((p) => p.id));
  }, [data, toast]);

  // j and k move through the list, "/" searches. Never while typing.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || at.closest('input, textarea, select, [contenteditable], dialog, [role=menu]')) return;
      if (e.key === '/') { e.preventDefault(); search.current?.focus(); }
      if (e.key !== 'j' && e.key !== 'k') return;
      const i = people.findIndex((p) => p.id === id);
      const next = people[i === -1 ? 0 : Math.min(people.length - 1, Math.max(0, i + (e.key === 'j' ? 1 : -1)))];
      if (next) go(`${base}/today/${next.id}`);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [people, id, base, go]);

  const reviews = data?.reviews ?? [];
  return (
    <div className="flex h-full">
      <section aria-label="Today's students" className={cx('flex w-full shrink-0 flex-col border-r border-line bg-paper lg:w-[292px]', id && 'max-lg:hidden')}>
        <header className="flex items-center gap-2 px-4 pt-3.5 pb-2.5">
          <div className="flex-1"><h2 className="text-lg">Today</h2><p className="text-sm text-soft">{fullDate(now)}</p></div>
          <Button size="sm" icon={<Plus size={15} aria-hidden />} onClick={() => setDesk(true)}>New enquiry</Button>
        </header>
        <div className="relative px-4 pb-2.5">
          <MagnifyingGlass size={16} className="pointer-events-none absolute top-[11px] left-7 text-soft" aria-hidden />
          <input ref={search} type="search" aria-label="Find one of your students" placeholder="Find a student" className="field pl-9" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setFind(''); e.currentTarget.blur(); } if (e.key === 'Enter' && people[0]) { open(people[0].id); setFind(''); e.currentTarget.blur(); } }} />
        </div>
        <div className="scroll min-h-0 flex-1 px-2 pb-4">
          {error && !data ? <div className="p-2"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div> : !data ? <Bones rows={6} className="px-2" /> : (
            <>
              {reviews.map((r) => <ReviewRow key={r.id} review={r} onAnswered={(student, helps) => (helps ? open(student) : id === r.studentId && go(`${base}/today`))} />)}
              {GROUPS.map(({ bucket, title }) => {
                const rows = people.filter((p) => p.bucket === bucket);
                if (!rows.length) return null;
                return (
                  <section key={bucket} aria-label={title} className="mb-1.5">
                    <h3 className={cx('flex items-baseline justify-between px-2.5 pt-2.5 pb-1 text-sm font-[560]', bucket === 'offer' || bucket === 'waiting' || bucket === 'overdue' ? 'text-due' : 'text-soft')}>{title}<span className="font-normal text-soft">{rows.length}</span></h3>
                    <ul>{rows.map((p) => <li key={p.id}><Row p={p} now={now} on={p.id === id} onOpen={() => open(p.id)} /></li>)}</ul>
                  </section>
                );
              })}
              {people.length === 0 && <p className="px-3 py-8 text-center text-sm text-soft">{find ? <>Nobody of yours matches “{find}”. <button type="button" className="text-leaf underline" onClick={() => go(`${base}/students`)}>Search everyone, closed records too</button></> : 'Nobody is waiting for you.'}</p>}
            </>
          )}
        </div>
      </section>
      <section className={cx('min-w-0 flex-1 bg-paper', !id && 'max-lg:hidden')} aria-label="Student">
        {id ? <Record key={id} id={id} onBack={() => go(`${base}/today`)} /> : data ? <Start data={data} now={now} onOpen={open} /> : null}
      </section>
      {desk && <DeskDialog onClose={() => setDesk(false)} />}
    </div>
  );
}

function Row({ p, now, on, onOpen }: { p: TodayPerson; now: number; on: boolean; onOpen: () => void }) {
  const Icon = p.last?.channel ? CHANNEL_ICON[p.last.channel] : null;
  const slow = p.since !== null && workingTimeBetween(p.since, now) > WAIT_TARGET_MINUTES * MINUTE;
  const left = Math.max(0, (p.offerExpires ?? 0) - now);
  const side = p.bucket === 'offer' ? `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')}`
    : p.bucket === 'waiting' ? duration(now - p.since!)
    : p.due ? (dayName(p.due, now) === 'Today' ? clockTime(p.due) : dayName(p.due, now)) : '';
  const line = p.bucket === 'offer' ? `${courseName(p.course)}, ${p.language === 'hi' ? 'Hindi' : 'English'}. Accept or it moves on`
    : p.bucket === 'waiting' ? (p.last?.text || (p.last?.kind === 'enquiry' ? `New enquiry, ${courseName(p.course)}` : 'Waiting'))
    : p.step ? `${STEP_KINDS[p.step]}${p.note ? `: ${p.note}` : ''}` : p.bucket === 'none' ? 'Nothing is planned' : (p.last?.text ?? '');
  const urgent = p.bucket === 'offer' || p.bucket === 'overdue' || slow;
  return (
    <button type="button" onClick={onOpen} aria-current={on ? 'true' : undefined} className={cx('relative block w-full rounded-md px-2.5 py-2 text-left transition-colors', on ? 'bg-white shadow-[0_0_0_1px_var(--color-edge)]' : 'hover:bg-well')}>
      {on && <span className="absolute inset-y-2 -left-0.5 w-1 rounded-full bg-leaf" aria-hidden />}
      <span className="flex items-baseline justify-between gap-2"><b className="truncate">{p.name}</b><span className={cx('text-sm whitespace-nowrap', urgent ? 'font-[600] text-due' : 'text-soft')}>{side}</span></span>
      <span className="flex items-center gap-1.5 text-sm text-soft">
        {p.bucket === 'waiting' && Icon && <Icon size={15} className="shrink-0" aria-label={CHANNELS[p.last!.channel!]} />}
        <span className="truncate">{line}</span>
      </span>
      {p.covering && <span className="text-sm text-due">Covering for {firstName(p.covering)}</span>}
    </button>
  );
}

/** Nothing opens by itself, because every opened record is logged. */
function Start({ data, now, onOpen }: { data: TodayData; now: number; onOpen: (id: string) => void }) {
  const { me } = useSession();
  const guide = useGuide();
  const hour = istParts(now).hour;
  const count = (b: Bucket) => data.people.filter((p) => p.bucket === b).length;
  const first = data.people[0];
  const parts = [count('offer') && `${plural(count('offer'), 'new student')} to accept`, count('waiting') && `${count('waiting')} waiting for a reply`, count('overdue') && `${count('overdue')} overdue`, count('today') && `${count('today')} due today`].filter(Boolean) as string[];
  const urgent = first && first.bucket !== 'later';
  return (
    <div className="scroll flex h-full flex-col px-[7%] py-8">
      <div className="my-auto max-w-[740px]">
        <h1 className="text-2xl font-[620]">Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}, {firstName(me.name)}</h1>
        <p className="mt-2 text-lg text-soft">{parts.length ? `You have ${listed(parts)}.` : 'Nobody is waiting for you.'}</p>
        {first && urgent && (
          <button type="button" onClick={() => onOpen(first.id)} className="group mt-7 flex w-full items-center gap-4 rounded-lg border border-edge bg-white px-5 py-4 text-left shadow-lift transition-colors hover:border-leaf">
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-soft">Start here</span>
              <span className="block text-xl font-[600]">{first.name}</span>
              <span className="mt-0.5 block truncate text-soft">{first.bucket === 'offer' ? 'New for you. Accept, or it goes to someone else.' : first.bucket === 'waiting' ? <>Waiting {duration(now - first.since!)}. “{first.last?.text}”</> : first.step ? `${STEP_KINDS[first.step]}${first.note ? `: ${first.note}` : ''}` : 'Nothing is planned'}</span>
            </span>
            <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-leaf text-white transition-transform group-hover:translate-x-0.5"><ArrowRight size={20} aria-hidden /></span>
          </button>
        )}
        <DayAhead people={data.people} now={now} onOpen={onOpen} />
        <p className="mt-7 text-sm text-soft">Records open only when you choose one, and each opening is logged. Keys: <Key>j</Key> <Key>k</Key> move through the list, <Key>r</Key> replies, <Key>/</Key> searches.</p>
        {guide && <p className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-4 text-sm text-soft">Reviewing EduCRM? The guide says what to try, and lets you be the student. <Button size="sm" icon={<Compass size={16} aria-hidden />} onClick={guide}>Open the guide</Button></p>}
      </div>
    </div>
  );
}

const Key = ({ children }: { children: string }) => <kbd className="rounded border border-edge bg-white px-1.5">{children}</kbd>;

const HOURS = [10, 11, 12, 13, 14, 15, 16, 17];
/** The working day as one line, so a free hour for the next student is easy to see. */
function DayAhead({ people, now, onOpen }: { people: TodayPerson[]; now: number; onOpen: (id: string) => void }) {
  const planned = people.filter((p) => p.due !== null && dayName(p.due, now) === 'Today').sort((a, b) => a.due! - b.due!);
  if (!planned.length) return null;
  const clock = istParts(now);
  const passed = (clock.hour * 60 + clock.minute - 600) / 480;
  return (
    <section aria-labelledby="day-ahead" className="mt-9 max-sm:hidden">
      <h2 id="day-ahead" className="text-base">Planned for today</h2>
      <div className="relative mt-2 grid grid-cols-8">
        {HOURS.map((hour) => (
          <div key={hour} className="flex min-h-20 min-w-0 flex-col justify-end gap-1 border-l border-line px-1 pb-1.5 last:border-r">
            {planned.filter((p) => Math.min(17, Math.max(10, istParts(p.due!).hour)) === hour).map((p) => (
              <button key={p.id} type="button" onClick={() => onOpen(p.id)} title={`${clockTime(p.due!)}, ${p.name}. ${p.step ? STEP_KINDS[p.step] : ''}${p.note ? `: ${p.note}` : ''}`} className={cx('truncate rounded-sm px-1.5 py-1 text-left text-sm font-[560] hover:text-white', p.due! < now ? 'bg-due-tint text-due hover:bg-due' : 'bg-leaf-tint text-leaf-dark hover:bg-leaf')}>
                <span className="block text-xs font-normal">{clockTime(p.due!)}</span>{firstName(p.name)}
              </button>
            ))}
          </div>
        ))}
        {passed > 0 && passed < 1 && <span className="pointer-events-none absolute inset-y-0 w-0.5 bg-marigold" style={{ left: `${passed * 100}%` }}><span className="absolute -top-1.5 -left-1 size-2.5 rounded-full bg-marigold" /><span className="sr-only">Now</span></span>}
      </div>
      <div className="grid grid-cols-8 border-t-2 border-leaf pt-1 text-xs text-soft" aria-hidden>{HOURS.map((h) => <span key={h}>{h > 12 ? h - 12 : h} {h < 12 ? 'am' : 'pm'}</span>)}</div>
    </section>
  );
}

interface Answered { studentId: string; helps?: boolean; helper?: string | null; link?: 'whatsapp' | 'sms' | null }

/** Two people, one phone number. A family, or the same student again? A person decides. */
export function ReviewRow({ review: r, onAnswered }: { review: Review; onAnswered?: (studentId: string, helps: boolean) => void }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useDo();
  const older = firstName(r.otherName ?? '');
  const newer = firstName(r.name);
  const answer = (choice: string) => void run(async () => {
    const a = await api.post<Answered>(`/reviews/${r.id}`, { choice });
    toast(choice === 'different' ? 'Kept as two students' : choice !== 'same' ? 'Added to the right timeline'
      : a.helps ? `Joined into one timeline. ${a.link ? `A private link went to the phone ${channelVia(a.link)}` : 'No link was sent, because the student stopped WhatsApp and SMS'}.`
      : a.helper ? `Joined. ${a.helper} helps them from here.` : 'Joined. They are waiting for the next free counsellor.');
    setOpen(false);
    if (choice === 'same') onAnswered?.(a.studentId, !!a.helps);
  }).then(() => queries.invalidateQueries());
  const shared = r.kind === 'shared_message';
  const Icon = shared ? HandWaving : UsersFour;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="mb-1.5 flex w-full items-center gap-2.5 rounded-md border border-due-line bg-due-tint px-2.5 py-2 text-left">
        <Icon size={20} className="shrink-0 text-due" aria-hidden />
        <span className="min-w-0 flex-1 text-sm"><b className="block">{shared ? 'Who sent this message?' : 'Same person?'}</b><span className="block truncate">{r.name} and {r.otherName}</span></span>
        <CaretRight size={15} className="text-due" aria-hidden />
      </button>
      {open && (
        <Dialog title={shared ? 'Two students share this number' : 'Is this the same person?'} onClose={() => setOpen(false)}
          footer={shared ? undefined : <><Button disabled={busy} onClick={() => answer('different')}>Different people</Button><Button kind="primary" busy={busy} onClick={() => answer('same')}>Same person, join them</Button></>}>
          {error && <Notice tone="stop">{error.message}</Notice>}
          {shared ? (
            <>
              <p>A {CHANNELS[r.channel!]} message came from a number that both {r.name} and {r.otherName} use:</p>
              <blockquote className="rounded-md border border-line bg-paper px-3.5 py-2.5">{r.text}</blockquote>
              <div className="flex flex-wrap gap-2"><Button kind="primary" busy={busy} onClick={() => answer(r.studentId)}>{r.name} sent it</Button><Button kind="primary" busy={busy} onClick={() => answer(r.otherId!)}>{r.otherName} sent it</Button></div>
            </>
          ) : (
            <>
              <p><b>{r.name}</b> just enquired with the same phone number as <b>{r.otherName}</b>, who is already a student here.</p>
              <p>Families often share a phone, so nothing was joined and {newer} was told nothing. Ask, then choose.</p>
              <div className="rounded-md bg-well px-3.5 py-3 text-sm">
                <b>If you join them</b>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  <li>Everything goes on {older}'s timeline, and nothing is lost.</li>
                  <li>Any “stop” on either record still holds.</li>
                  <li>The page {newer} has open closes, and a one-time link goes to the phone itself. Anybody can type somebody else's number, so the form alone never opens an earlier record.</li>
                </ul>
              </div>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

/** How somebody new gets in: at the desk, on the website, or typed by whoever picked up the phone. */
export function DeskDialog({ onClose }: { onClose: () => void }) {
  const { api, me } = useSession();
  const toast = useToast();
  const walk = `${me.studentOrigin}/walk-in/${api.workspace}`;
  /** Leaves nobody signed in on a device that many people use. */
  const shared = `${walk}?tablet`;
  const form = `${me.studentOrigin}/e/${api.workspace}`;
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast('Link copied')).catch(() => toast(text, 'plain'));
  return (
    <Dialog title="Bring in a new student" onClose={onClose}>
      <div className="flex flex-col items-center gap-5 sm:flex-row sm:items-start">
        <Qr value={walk} label="QR code for the front desk form" />
        <div className="space-y-2.5">
          <h3>At the front desk</h3>
          <p className="text-soft">Visitors scan this with their own phone and type their details, so nobody writes a number on paper. The timeline records it as a walk-in.</p>
          <p className="text-soft">For a tablet or computer that stays at the desk, use the form below. It forgets each visitor.</p>
          <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void window.open(shared, '_blank', 'noopener')}>Open the desk form</Button><Button size="sm" kind="quiet" icon={<LinkSimple size={16} aria-hidden />} onClick={() => copy(shared)}>Copy link</Button></div>
        </div>
      </div>
      <hr className="border-line" />
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1"><h3>Website enquiry form</h3><p className="text-sm text-soft">The same form, for the website and advertisements.</p></div>
        <Button size="sm" onClick={() => void window.open(form, '_blank', 'noopener')}>Open the form</Button><Button size="sm" kind="quiet" icon={<LinkSimple size={16} aria-hidden />} onClick={() => copy(form)}>Copy link</Button>
      </div>
    </Dialog>
  );
}
