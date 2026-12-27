import { ArrowCounterClockwise, ArrowDown, ArrowLeft, CaretDown, DoorOpen, DotsThree, Eraser, Headset, IdentificationCard, LinkSimple, ListBullets, LockKey, NotePencil, Phone, SidebarSimple, UserSwitch, VideoCamera, X, XCircle } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { CHANNELS, CLOSE_REASONS, STAGES, STAGE_LABEL, STAGE_MEANING, type Channel, type CloseReason } from '../../shared/domain.ts';
import { can } from '../../shared/policy.ts';
import { clockTime, dayAndTimeIn } from '../../shared/time.ts';
import { CHANNEL_ICON } from '../../ui/channels.tsx';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Dialog, Empty, IconButton, Menu, Notice, cx, useDo, type ApiError } from '../../ui/kit.tsx';
import { channelVia, courseName, firstName } from '../../ui/words.ts';
import { useCalls, type CallKind } from '../lib/calls.tsx';
import { dropDrafts } from '../lib/drafts.ts';
import { useSession } from '../lib/session.tsx';
import type { StudentRecord, TimelineEvent } from '../lib/types.ts';
import { openStudentPage } from '../lib/windows.ts';
import { Composer } from './Composer.tsx';
import { CloseDialog, DetailsDialog, OutcomeDialog, ReopenDialog, ReplaceDialog, StepDialog, TextDialog, useChange } from './dialogs.tsx';
import { usePrivateLink } from './link.ts';
import { Panel } from './Panel.tsx';
import { ProgrammesDialog } from './ProgrammesDialog.tsx';
import { ReassignDialog } from './ReassignDialog.tsx';
import { ChoicesItem, DayLine, TimelineItem, channelsIn, dayLabel, rowsOf } from './TimelineItem.tsx';
import { When } from './When.tsx';
import { WhyThem } from './WhyThem.tsx';

type Open = 'outcome' | 'programmes' | 'details' | 'note' | 'visit' | 'close' | 'reopen' | 'step' | 'reassign' | null;

export function Record({ id, onBack }: { id: string; onBack: () => void }) {
  const { api, live } = useSession();
  const { data, error, refetch } = useQuery({ queryKey: ['student', id], queryFn: () => api.get<StudentRecord>(`/students/${id}`), refetchInterval: live === 'live' ? false : 20_000 });
  const search = useSearch();
  const [, go] = useLocation();
  const [path] = useLocation();
  const [open, setOpen] = useState<Open>(null);
  const [drawer, setDrawer] = useState(false);
  /** The entry on the timeline that a fact beside it comes from. */
  const [source, setSource] = useState<{ event: number } | null>(null);
  useEffect(() => {
    if (new URLSearchParams(search).get('do') !== 'outcome') return;
    setOpen('outcome');
    go(path, { replace: true });
  }, [search, go, path]);

  const side = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!drawer) return;
    const before = document.activeElement as HTMLElement | null;
    side.current?.querySelector('button')?.focus();
    // A dialog opened from the drawer handles its own Escape first.
    const keys = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setDrawer(false); };
    addEventListener('keydown', keys);
    return () => { removeEventListener('keydown', keys); before?.focus(); };
  }, [drawer]);

  const queries = useQueryClient();
  const erased = (error as ApiError | null)?.code === 'erased';
  useEffect(() => {
    if (!erased) return;
    dropDrafts(id);
    // The copy in this tab goes too, as soon as nothing on the screen uses it.
    return () => queries.removeQueries({ queryKey: ['student', id] });
  }, [erased, id, queries]);

  if (erased) return <Empty title="This student deleted their details" action={<Button onClick={onBack}>Back to my list</Button>} icon={<Eraser size={30} />}>Nothing is left to show. Their name, number and messages are gone, and the activity log keeps only that it happened.</Empty>;
  if (error && (!data || (error as ApiError).status === 404)) {
    const moved = (error as ApiError).code === 'moved';
    return (
      <Empty title={moved ? error.message : 'This record is closed to you'} action={moved || (error as ApiError).status === 404 ? <Button onClick={onBack}>Back to my list</Button> : <Button onClick={() => void refetch()}>Try again</Button>} icon={<LockKey size={30} />}>
        {moved ? 'Their timeline is now with the new counsellor.' : (error as ApiError).status === 404 ? "It may belong to someone else, or it may not exist. Either way the answer is the same, and the attempt was logged." : error.message}
      </Empty>
    );
  }
  if (!data) return <Bones rows={7} className="p-6" />;
  const close = () => setOpen(null);
  const panel = <Panel record={data} onSource={(event) => { setDrawer(false); setSource({ event }); }} onOutcome={() => setOpen('outcome')} onProgrammes={() => setOpen('programmes')} onDetails={() => setOpen('details')} />;
  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <Header record={data} onOpen={setOpen} onBack={onBack} onDrawer={() => setDrawer(true)} />
        <Conversation key={id} record={data} source={source} />
      </div>
      <aside className="scroll hidden w-[318px] shrink-0 border-l border-line bg-white min-[1180px]:block" aria-label={`About ${data.student.name}`}>{panel}</aside>
      {drawer && (
        <div className="fixed inset-0 z-30 bg-rail/40 min-[1180px]:hidden" onMouseDown={(e) => e.target === e.currentTarget && setDrawer(false)}>
          <aside ref={side} className="scroll absolute inset-y-0 right-0 w-[min(340px,92vw)] animate-arrive bg-white shadow-panel" aria-label={`About ${data.student.name}`}>
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-white py-2 pr-2 pl-5"><b>{data.student.name}</b><IconButton label="Close details" onClick={() => setDrawer(false)}><X size={18} /></IconButton></div>
            {panel}
          </aside>
        </div>
      )}
      {open === 'outcome' && <OutcomeDialog record={data} onClose={close} />}
      {open === 'programmes' && <ProgrammesDialog record={data} onClose={close} />}
      {open === 'details' && <DetailsDialog record={data} onClose={close} onPassed={onBack} />}
      {(open === 'note' || open === 'visit') && <TextDialog record={data} kind={open} onClose={close} />}
      {open === 'close' && <CloseDialog record={data} onClose={close} />}
      {open === 'reopen' && <ReopenDialog record={data} onClose={close} />}
      {open === 'step' && <StepDialog record={data} onClose={close} />}
      {open === 'reassign' && <ReassignDialog student={{ id, name: data.student.name, language: data.student.language, version: data.student.version, ownerId: data.student.owner?.id ?? null }} onClose={close} />}
    </div>
  );
}

// ── Who this is, and how far they have come ───────────────────────────────────

function Header({ record, onOpen, onBack, onDrawer }: { record: StudentRecord; onOpen: (o: Open) => void; onBack: () => void; onDrawer: () => void }) {
  const { api, me } = useSession();
  const { current, start } = useCalls();
  const link = usePrivateLink(record);
  const { student, online } = record;
  const name = firstName(student.name);
  const now = useOfficeNow(1000 * (record.offer?.state === 'offered' ? 1 : 15));
  const { busy, error, change } = useChange(student.id);
  const [stage, setStage] = useState(false);
  const mine = student.own && can(me.role, 'student.contact');
  const closed = student.stage === 'closed';
  const calling = !!current && current.phase !== 'ended';
  const noCalls = !record.permissions.call ? `${name} has not allowed calls yet` : !record.permissions.call.allowed ? `${name} stopped calls` : null;
  const browser = me.channels.call.transport !== 'unavailable';
  // A browser call needs somebody at the other end. In a test workspace that is the reviewer, in a second window.
  const [awaiting, setAwaiting] = useState<CallKind | null>(null);
  const [link2, setLink2] = useState<string | null>(null);
  const second = useDo();
  const be = (kind: CallKind | null) => {
    setAwaiting(kind);
    setLink2(null);
    void second.run(async () => setLink2(await openStudentPage(api, student.id))).then((ok) => { if (!ok) setAwaiting(null); });
  };
  const call = (kind: CallKind) => (kind === 'phone' || online || !me.demo ? void start(student, kind) : be(kind));
  useEffect(() => {
    if (!online) return;
    setLink2(null);
    if (!awaiting) return;
    setAwaiting(null);
    void start({ id: student.id, name: student.name }, awaiting);
  }, [online, awaiting, start, student.id, student.name]);
  useEffect(() => {
    if (!awaiting) return;
    const patience = setTimeout(() => setAwaiting(null), 90_000);
    return () => clearTimeout(patience);
  }, [awaiting]);
  const away = me.demo ? `Opens ${name}'s page, so you can answer` : `${name} needs the private page open`;
  const offered = record.offer?.state === 'offered' && !student.accepted && student.own;
  const left = (record.offer?.expiresAt ?? now) - now;

  return (
    <header className="border-b border-line bg-white px-4 pt-3 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <IconButton label="Back to the list" className="-ml-2 lg:hidden" onClick={onBack}><ArrowLeft size={19} /></IconButton>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-xl [font-stretch:104%]"><span className="truncate">{student.name}</span>
            {online && <span className="inline-flex items-center gap-1.5 text-sm font-normal tracking-normal whitespace-nowrap text-leaf"><span className="size-2 rounded-full bg-leaf" aria-hidden /> <span className="max-sm:sr-only">On the private page</span></span>}
          </h1>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-soft">
            {courseName(student.course)}, {student.language === 'hi' ? 'Hindi' : 'English'}
            <span className="inline-flex items-center gap-1" title="Masked for everyone. No role can see the number."><LockKey size={13} aria-hidden /> {record.contacts.phone}</span>
            {me.demo && !online && !closed && <button type="button" className="text-leaf underline" title="Test workspace: opens the student's private page in a second window" onClick={() => be(null)}>Be {name}</button>}
            {!student.own && student.owner && <span>With {student.owner.name}</span>}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {mine && !closed && (
            <>
              <Menu label={`Call ${name}`} className={cx('inline-flex min-h-[38px] items-center gap-1.5 rounded-md px-3.5 font-[560] text-white', noCalls ? 'bg-soft hover:bg-ink' : 'bg-leaf hover:bg-leaf-dark', calling && 'pointer-events-none opacity-50')}
                trigger={<><Phone size={17} weight="fill" className={cx(awaiting && 'animate-pulse-slow')} aria-hidden /> <span className="max-sm:hidden">{awaiting ? `Waiting for ${name}` : 'Call'}</span> <CaretDown size={12} aria-hidden /></>}
                items={[
                  { label: 'Phone call', icon: <Phone size={18} />, note: noCalls ?? (me.phone.transport === 'simulated' ? 'Simulated. No number is dialled or shown' : me.phone.note), disabled: !!noCalls || me.phone.transport === 'unavailable', onPick: () => call('phone') },
                  { label: 'Voice call in the browser', icon: <Headset size={18} />, note: noCalls ?? (!browser ? me.channels.call.note : online ? 'Real audio, private page to this browser' : away), disabled: !!noCalls || !browser || (!online && !me.demo), onPick: () => call('voice') },
                  { label: 'Video call in the browser', icon: <VideoCamera size={18} />, note: noCalls ?? (!browser ? me.channels.video.note : online ? 'Real video, private page to this browser' : away), disabled: !!noCalls || !browser || (!online && !me.demo), onPick: () => call('video') },
                  null,
                  { label: 'Send the private page link', icon: <LinkSimple size={18} />, note: link.via ? 'Works once, for 30 minutes' : `There is no channel it could go on`, disabled: !link.via || link.busy, onPick: link.send },
                ]} />
              <Button icon={<DoorOpen size={17} aria-hidden />} className="max-sm:hidden" onClick={() => onOpen('visit')}>Log visit</Button>
            </>
          )}
          {(mine || can(me.role, 'student.reassign')) && (
            <Menu label="More actions" className="inline-flex size-[38px] items-center justify-center rounded-md border border-edge bg-white hover:border-leaf" trigger={<DotsThree size={20} weight="bold" aria-hidden />}
              items={[
                ...(mine && !closed ? [{ label: 'Correct the details', icon: <IdentificationCard size={18} />, onPick: () => onOpen('details') }] : []),
                ...(mine ? [{ label: 'Add a note', icon: <NotePencil size={18} />, onPick: () => onOpen('note') }, { label: 'Log an office visit', icon: <DoorOpen size={18} />, onPick: () => onOpen('visit') }] : []),
                ...(can(me.role, 'student.reassign') && !closed ? [{ label: 'Move to someone else', icon: <UserSwitch size={18} />, onPick: () => onOpen('reassign') }] : []),
                ...(mine ? [null, closed ? { label: 'Reopen', icon: <ArrowCounterClockwise size={18} />, onPick: () => onOpen('reopen') } : { label: 'Close this student', icon: <XCircle size={18} />, danger: true, onPick: () => onOpen('close') }] : []),
              ]} />
          )}
          <IconButton label="Show details" className="border border-edge min-[1180px]:hidden" onClick={onDrawer}><SidebarSimple size={19} className="-scale-x-100" /></IconButton>
        </div>
      </div>

      <div className="mt-2.5 flex items-stretch gap-1" role="group" aria-label="Stage">
        {closed ? (
          <button type="button" onClick={() => setStage(true)} className="mb-2.5 rounded-md bg-well px-3 py-1.5 text-sm">Closed: {CLOSE_REASONS[student.closeReason as CloseReason] ?? 'no reason recorded'}</button>
        ) : STAGES.map((s) => {
          const at = STAGES.indexOf(student.stage as (typeof STAGES)[number]);
          const i = STAGES.indexOf(s);
          return (
            <button key={s} type="button" onClick={() => setStage(true)} aria-current={i === at ? 'step' : undefined} title={STAGE_MEANING[s]} className="group/s flex-1 pb-2.5 text-left">
              <span className={cx('block h-[5px] rounded-full transition-colors', i < at ? 'bg-leaf' : i === at ? 'bg-marigold' : 'bg-line')} />
              <span className={cx('mt-1 block truncate text-sm group-hover/s:text-ink', i === at ? 'font-[600] text-ink' : i < at ? 'text-soft' : 'text-faint')}>{STAGE_LABEL[s]}</span>
            </button>
          );
        })}
      </div>

      {offered && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md bg-due-tint px-3.5 py-2.5">
          <div className="min-w-0 flex-1"><b>New for you.</b> <span className="text-ink/85">{record.offer!.summary}.</span> <span className="text-sm text-due">{left > 0 ? `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')} left, then it goes to someone else` : 'Moving to someone else'}</span><WhyThem offer={record.offer!} /></div>
          <Button kind="primary" busy={busy} onClick={() => void change('/accept', {}, `${name} is yours`)}>Accept</Button>
        </div>
      )}
      {closed && mine && <div className="mb-3"><Notice action={<Button size="sm" onClick={() => onOpen('reopen')}>Reopen</Button>}>If they write again, this record reopens by itself.</Notice></div>}
      {(error || link.error || second.error) && <div className="mb-3"><Notice tone="stop">{(error ?? link.error ?? second.error)!.message}</Notice></div>}
      {link2 && <div className="mb-3"><Notice tone="due" title="Your browser blocked the second window"><a className="font-[560] text-leaf underline" href={link2} target="_blank" rel="noreferrer" onClick={() => setLink2(null)}>Open {name}'s page</a>{awaiting ? ' yourself, and the call starts by itself.' : ' yourself, or allow pop-ups for this address.'}</Notice></div>}
      {stage && <StageDialog record={record} onClose={() => setStage(false)} />}
    </header>
  );
}

/** Nobody drags a card. Each stage is reached by something that happened. */
function StageDialog({ record, onClose }: { record: StudentRecord; onClose: () => void }) {
  const at = STAGES.indexOf(record.student.stage as (typeof STAGES)[number]);
  return (
    <Dialog title="How this stage was reached" onClose={onClose}>
      <p className="text-soft">Stages can't be set by hand. They follow from replies, calls, outcomes and applications.</p>
      <ol className="space-y-3">
        {STAGES.map((s, i) => {
          const why = record.timeline.findLast((e) => e.kind === 'stage' && e.data['to'] === s);
          return (
            <li key={s} className={cx('flex gap-3', i > at && 'text-faint')}>
              <span className={cx('mt-1.5 size-2.5 shrink-0 rounded-full', i < at ? 'bg-leaf' : i === at ? 'bg-marigold' : 'bg-line')} aria-hidden />
              <div><b>{STAGE_LABEL[s]}</b><div className="text-sm">{why ? `${why.data['because']}, ${dayAndTimeIn(why.at, record.now)}` : i <= at ? (s === 'new' ? `Enquired ${dayAndTimeIn(record.student.createdAt, record.now)}` : 'Passed along the way') : STAGE_MEANING[s]}</div></div>
            </li>
          );
        })}
      </ol>
    </Dialog>
  );
}

// ── The one line ──────────────────────────────────────────────────────────────

const ALL: Channel[] = ['chat', 'whatsapp', 'sms', 'email', 'call', 'video', 'visit'];

function Conversation({ record, source }: { record: StudentRecord; source: { event: number } | null }) {
  const { api, me } = useSession();
  const { student } = record;
  const name = firstName(student.name);
  const now = useOfficeNow();
  const [older, setOlder] = useState<{ events: TimelineEvent[]; more: boolean } | null>(null);
  const [only, setOnly] = useState<Channel | null>(null);
  const loading = useDo();
  const tools = useChange(student.id);
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [unread, setUnread] = useState(false);
  const [jump, setJump] = useState<number | null>(null);
  useEffect(() => { if (source) { setOnly(null); setJump(source.event); } }, [source]);

  // A live refresh returns the newest page. Older pages stay where they are.
  const all = useMemo(() => {
    const first = record.timeline[0]?.id ?? Infinity;
    return [...(older?.events.filter((e) => e.id < first) ?? []), ...record.timeline];
  }, [older, record.timeline]);
  const more = older ? older.more : record.more;
  const counts = useMemo(() => channelsIn(all), [all]);
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const shown = only ? all.filter((e) => e.channel === only) : all;
  const rows = rowsOf(shown, now);
  const newest = record.timeline.at(-1)?.id;

  const toEnd = useCallback((smooth = false) => { const el = box.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); setUnread(false); }, []);
  useLayoutEffect(() => { toEnd(); }, [toEnd, only]);
  useLayoutEffect(() => { if (atEnd.current) toEnd(); else setUnread(true); }, [newest, toEnd]);
  useEffect(() => {
    if (jump === null || only) return;
    setJump(null);
    const el = document.getElementById(`event-${jump}`);
    if (!el) return;
    atEnd.current = false;
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
    el.animate([{ backgroundColor: 'var(--color-marigold)' }, { backgroundColor: 'transparent' }], { duration: 1600, easing: 'ease-out' });
  }, [jump, only]);
  // The composer grows and shrinks. The last message stays in view if it was in view.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => atEnd.current && toEnd());
    watch.observe(el);
    return () => watch.disconnect();
  }, [toEnd]);

  const loadOlder = () => void loading.run(async () => {
    const el = box.current!;
    const before = el.scrollHeight;
    const page = await api.get<{ timeline: TimelineEvent[]; more: boolean }>(`/students/${student.id}?before=${all[0]!.id}`);
    atEnd.current = false;
    setOlder({ events: [...page.timeline, ...(older?.events ?? record.timeline)], more: page.more });
    requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight - before }));
  });
  const writes = student.own && can(me.role, 'student.contact') && student.stage !== 'closed';
  let day = '';
  return (
    <>
      {/* All eight share the width, so none of the seven channels is ever cut off. */}
      <div className="@container border-b border-line bg-paper px-2 sm:px-3">
        <div className="grid grid-cols-8 gap-0.5 py-1" role="group" aria-label="Filter the timeline by channel">
          {[null, ...ALL].map((c) => {
            const Icon = c ? CHANNEL_ICON[c] : ListBullets;
            const here = only === c;
            return (
              <button key={c ?? 'all'} type="button" aria-pressed={here} onClick={() => setOnly(here ? null : c)}
                className={cx('grid min-h-11 min-w-0 grid-cols-[1fr_auto_auto_1fr] content-center items-center gap-x-1 rounded-md px-0.5 text-sm @4xl:flex @4xl:min-h-8 @4xl:justify-center @4xl:gap-x-1.5', here ? 'bg-rail text-white' : 'text-ink hover:bg-well')}>
                <Icon size={17} weight={here ? 'fill' : 'regular'} className={cx('col-start-2', !here && 'text-leaf')} aria-hidden />
                <span className="col-span-full row-start-2 truncate text-center text-xs @max-md:sr-only @4xl:text-sm">{c ? CHANNELS[c] : 'Everything'}</span>
                <span className={cx('col-start-3 row-start-1 text-xs', !here && 'text-soft')}>{c ? (counts.get(c) ?? 0) : total}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={box} tabIndex={0} aria-label={`${student.name}'s timeline`} role="region" className="scroll h-full px-4 py-4 sm:px-5" onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; if (atEnd.current) setUnread(false); }}>
          <div className="mx-auto flex min-h-full max-w-[820px] flex-col justify-end">
            {more && !only && <div className="mb-3 text-center"><Button size="sm" kind="quiet" busy={loading.busy} onClick={loadOlder}>Show earlier</Button></div>}
            {loading.error && <Notice tone="stop">{loading.error.message}</Notice>}
            {only && !shown.length && <p className="py-8 text-center text-soft">Nothing with {name} {only === 'visit' ? 'at the front desk' : channelVia(only)} yet.</p>}
            <ol>
              {rows.map((row, i) => {
                const e = row[0]!;
                const label = dayLabel(e.at, now);
                const head = label !== day;
                day = label;
                return [
                  head && <DayLine key={`d${e.id}`}>{label}</DayLine>,
                  row.length > 1 ? <ChoicesItem key={e.id} events={row} student={name} now={now} last={i === rows.length - 1} /> : <TimelineItem key={e.id} event={e} student={name} now={now} last={i === rows.length - 1} tools={writes && e.actionId ? { busy: tools.busy, cancel: (a) => void tools.change(`/messages/${a}/cancel`, {}, 'Message cancelled'), release: (a) => void tools.change(`/messages/${a}/release`, {}, 'Message released') } : undefined} />,
                ];
              })}
            </ol>
            {tools.error && <Notice tone="stop">{tools.error.message}</Notice>}
          </div>
        </div>
        {unread && <Button size="sm" kind="primary" className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-lift" icon={<ArrowDown size={14} weight="bold" aria-hidden />} onClick={() => toEnd(true)}>New on the timeline</Button>}
      </div>
      {writes && record.suggestion && <SuggestionStrip key={record.suggestion.id} record={record} />}
      {writes ? <Composer record={record} /> : <ReadOnly record={record} />}
    </>
  );
}

function ReadOnly({ record }: { record: StudentRecord }) {
  const { me } = useSession();
  const [moving, setMoving] = useState(false);
  const { student } = record;
  if (student.own || student.stage === 'closed') return null;
  return (
    <div className="flex flex-wrap items-center gap-3 border-t border-line bg-white px-5 py-3">
      <p className="min-w-0 flex-1 text-sm text-soft">{student.owner ? `You can read this record. Only ${firstName(student.owner.name)} can write to ${firstName(student.name)}.` : `Nobody is helping ${firstName(student.name)} yet. ${student.queueReason ?? ''}`}</p>
      {can(me.role, 'student.reassign') && <Button kind={student.owner ? 'plain' : 'primary'} icon={<UserSwitch size={17} aria-hidden />} onClick={() => setMoving(true)}>{student.owner ? 'Move or take over' : 'Give to someone'}</Button>}
      {moving && <ReassignDialog student={{ id: student.id, name: student.name, language: student.language, version: student.version, ownerId: student.owner?.id ?? null }} onClose={() => setMoving(false)} />}
    </div>
  );
}

/** "Catch the promise": what the student asked for, ready to become a next step. A person decides. */
function SuggestionStrip({ record }: { record: StudentRecord }) {
  const s = record.suggestion!;
  const name = firstName(record.student.name);
  const { busy, error, change } = useChange(record.student.id);
  const [setting, setSetting] = useState(false);
  /** The time that would push out what is planned. */
  const [instead, setInstead] = useState<number | null>(null);
  const settle = (accept: boolean, at?: number, said?: string) => void change(`/suggestions/${s.id}`, { accept, ...(at ? { at } : {}) }, said);
  const add = (at: number) => { setSetting(false); if (record.step) setInstead(at); else settle(true, at, `Callback set for ${dayAndTimeIn(at, record.now)}`); };
  const replace = () => void change(`/suggestions/${s.id}`, { accept: true, at: instead, replaces: record.step?.id }, `Callback set for ${dayAndTimeIn(instead!, record.now)}`).then(() => setInstead(null));
  const withWhom = s.withWhom ? ` with ${s.withWhom}` : '';
  return (
    <div className="border-t border-due-line bg-due-tint px-4 py-2.5 sm:px-5" role="region" aria-label="Suggested next step">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          <b className="block">
            {s.kind === 'no_calls' ? `${name} asked for no calls` : s.at ? `${name} asked for a call: ${dayAndTimeIn(s.at, record.now)}${withWhom && `,${withWhom}`}` : s.ask === 'am_or_pm' ? `${name} asked for a call${withWhom}. Morning or evening?` : `${name} asked for a call${withWhom}. When?`}
          </b>
          <div className="truncate text-sm text-due" title={s.phrase}>“{s.phrase}”</div>
          <div className="text-sm text-soft">Found by fixed rules, not by AI.{s.kind === 'callback' && record.step ? ' Another step is planned, so you are asked before it is replaced.' : ''}</div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {s.kind === 'no_calls' ? <Button size="sm" kind="primary" busy={busy} onClick={() => settle(true, undefined, 'Calls switched off')}>Stop calls</Button>
            : s.at ? (
              <>
                <Button size="sm" kind="primary" busy={busy} onClick={() => add(s.at!)}>Add {clockTime(s.at)}</Button>
                {s.alternative && <Button size="sm" disabled={busy} onClick={() => add(s.alternative!)}>Office opens {dayAndTimeIn(s.alternative, record.now)}</Button>}
              </>
            ) : s.ask === 'am_or_pm' ? (s.options ?? []).map((o) => <Button key={o} size="sm" kind="primary" disabled={busy} onClick={() => add(o)}>{clockTime(o)}</Button>)
            : <Button size="sm" kind="primary" onClick={() => setSetting(true)}>Choose a time</Button>}
          <Button size="sm" kind="quiet" disabled={busy} onClick={() => settle(false)}>Dismiss</Button>
        </div>
      </div>
      {error && <p className="mt-1 text-sm text-stop" role="alert">{error.message}</p>}
      {setting && <TimeDialog name={name} now={record.now} busy={busy} onClose={() => setSetting(false)} onPick={add} />}
      {instead !== null && <ReplaceDialog record={record} at={instead} note={s.withWhom ? `With ${s.withWhom}` : ''} busy={busy} onClose={() => setInstead(null)} onReplace={replace} />}
    </div>
  );
}
function TimeDialog({ name, now, busy, onClose, onPick }: { name: string; now: number; busy: boolean; onClose: () => void; onPick: (at: number) => void }) {
  const [at, setAt] = useState<number | null>(null);
  return (
    <Dialog title={`When should you call ${name}?`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!at} onClick={() => at && onPick(at)}>Set callback</Button></>}>
      <When label="Callback" value={at} onChange={setAt} now={now} />
    </Dialog>
  );
}
