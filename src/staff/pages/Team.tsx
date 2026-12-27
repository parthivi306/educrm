import { CheckCircle, DotsThree } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { LANGUAGES } from '../../shared/domain.ts';
import { clockTime, dayAndTimeIn, duration } from '../../shared/time.ts';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Dialog, Empty, Field, Menu, Monogram, Notice, cx, useDo, useToast } from '../../ui/kit.tsx';
import { courseName, firstName, plural } from '../../ui/words.ts';
import { WaitingForYes } from '../Asks.tsx';
import { useSession } from '../lib/session.tsx';
import type { StuckStudent, TeamPerson, TeamView, Trouble } from '../lib/types.ts';
import { Record } from '../record/Record.tsx';
import { ReassignDialog } from '../record/ReassignDialog.tsx';
import { When, quickTimes } from '../record/When.tsx';
import { ReviewRow } from './Today.tsx';

/** Nobody is looking after these students right now. */
const URGENT = new Set<Trouble>(['unassigned', 'left', 'waiting']);

/** Why this student is on the lead's screen, in one sentence. */
function trouble(s: StuckStudent, now: number): string {
  const who = s.owner ? firstName(s.owner) : 'someone';
  if (s.trouble === 'unassigned') return `${s.why ?? 'Nobody has this student'}. Waiting ${duration(now - s.since)}`;
  if (s.trouble === 'waiting') return `Waiting ${duration(s.wait)} for ${who} to reply`;
  if (s.trouble === 'left') return `${who}'s access is stopped. ${s.wait ? `Waiting ${duration(s.wait)} for a reply` : 'Nobody can answer them'}`;
  if (s.trouble === 'missed') return `No answer ${s.missed} times. ${s.due ? `${who}'s next try ${s.due < now ? 'was due' : 'is'} ${dayAndTimeIn(s.due, now)}` : 'No next try is set'}`;
  if (s.trouble === 'overdue') return `${who}'s follow-up was due ${s.due ? dayAndTimeIn(s.due, now) : 'earlier'}`;
  return `A scheduled message waits for ${who} to review`;
}

/** The lead's question: who is stuck, and who can take them? */
export default function Team({ id }: { id?: string }) {
  const { api, base, live } = useSession();
  const [, go] = useLocation();
  const now = useOfficeNow();
  const { data, error, refetch } = useQuery({ queryKey: ['team'], queryFn: () => api.get<TeamView>('/team'), refetchInterval: (query) => (live === 'live' ? Math.max(60_000, query.state.data?.rest ?? 0) : 15_000) });
  const [moving, setMoving] = useState<StuckStudent | null>(null);
  const [away, setAway] = useState<TeamPerson | null>(null);
  const queries = useQueryClient();
  const toast = useToast();
  const sharing = useDo();
  if (id) return <Record key={id} id={id} onBack={() => go(`${base}/team`)} />;
  if (error && !data) return <div className="p-8"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={7} className="p-8" />;
  // Everyone whose counsellor has left, by counsellor.
  const orphans = new Map<string, StuckStudent[]>();
  for (const s of data.stuck) if (s.trouble === 'left') orphans.set(s.ownerId!, [...(orphans.get(s.ownerId!) ?? []), s]);
  const shareOut = (from: string) => void sharing.run(async () => {
    const { moved, left } = await api.post<{ moved: number; left: number }>(`/people/${from}/share-out`);
    toast(`${plural(moved, 'student')} moved to colleagues who speak their language${left ? `. ${left} found no free place` : ''}`);
  }).then(() => queries.invalidateQueries());
  const free = data.people.filter((p) => p.onShift && !p.awayUntil).reduce((n, p) => n + Math.max(0, p.capacity - p.inUse), 0);
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto grid max-w-[1180px] gap-x-10 gap-y-8 min-[1000px]:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-labelledby="stuck">
          <h1 id="stuck" className="text-xl">{data.stuck.length ? `${plural(data.stuck.length, 'student')} ${data.stuck.length === 1 ? 'needs' : 'need'} you` : 'Nobody is stuck'}</h1>
          <p className="text-soft">{data.team} team, {plural(data.open, 'open student')}. The most urgent come first.{data.rest > 0 && ` As of ${clockTime(data.now)}.`}</p>
          <WaitingForYes className="mt-4" />
          {data.reviews.length > 0 && <div className="mt-4 max-w-md">{data.reviews.map((r) => <ReviewRow key={r.id} review={r} onAnswered={(student, helps) => helps && go(`${base}/team/${student}`)} />)}</div>}
          {[...orphans].map(([from, theirs]) => (
            <div key={from} className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-due-line bg-due-tint px-4 py-3">
              <p className="min-w-0 flex-1 basis-60"><b>{theirs[0]!.owner} can't sign in any more, and has {plural(theirs.length, 'student')}.</b> <span className="text-ink/85">Share them out by language and free places, or move them one by one.</span></p>
              <Button kind="primary" busy={sharing.busy} onClick={() => shareOut(from)}>Share them out</Button>
              {sharing.error && <p className="basis-full text-sm text-stop" role="alert">{sharing.error.message}</p>}
            </div>
          ))}
          {data.stuck.length === 0 ? <Empty icon={<CheckCircle size={34} weight="fill" />} title="Everyone has been answered in time">Students appear here after 15 minutes without a reply, after three missed follow-ups, or when nobody has accepted them.</Empty> : (
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {data.stuck.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <span className={cx('w-1 self-stretch rounded-full', URGENT.has(s.trouble) ? 'bg-due' : 'bg-marigold')} aria-hidden />
                  <div className="min-w-0 flex-1 basis-60">
                    <button type="button" className="text-left text-base font-[600] hover:underline" onClick={() => go(`${base}/team/${s.id}`)}>{s.name}</button>
                    <div className={URGENT.has(s.trouble) ? 'text-due' : ''}>{trouble(s, now)}</div>
                    <div className="text-sm text-soft">{courseName(s.course)}, {LANGUAGES[s.language]}</div>
                  </div>
                  <div className="flex gap-2"><Button size="sm" kind="quiet" onClick={() => go(`${base}/team/${s.id}`)}>Open</Button><Button size="sm" kind={s.trouble === 'unassigned' || s.trouble === 'left' ? 'primary' : 'plain'} onClick={() => setMoving(s)}>{s.ownerId ? 'Move' : 'Give to someone'}</Button></div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="people">
          <h2 id="people" className="text-lg">On the floor</h2>
          <p className="text-soft">{plural(free, 'free place')} on shift now</p>
          <ul className="mt-4 space-y-2.5">{data.people.map((p) => <Person key={p.id} p={p} now={now} onAway={() => setAway(p)} />)}</ul>
          <p className="mt-4 text-sm text-soft">New students go to someone on shift who speaks their language and has the most room. The reason is written on each timeline.</p>
        </section>
      </div>
      {moving && <ReassignDialog student={moving} onClose={() => setMoving(null)} />}
      {away && <AwayDialog person={away} team={data.people} now={data.now} onClose={() => setAway(null)} />}
    </div>
  );
}

function Person({ p, now, onAway }: { p: TeamPerson; now: number; onAway: () => void }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const { busy, run, error } = useDo();
  const here = p.onShift && !p.awayUntil;
  const shift = (onShift: boolean, said: string) => void run(() => api.post(`/people/${p.id}/shift`, { onShift, awayUntil: null })).then((ok) => { void queries.invalidateQueries({ queryKey: ['team'] }); if (ok) toast(said); });
  const full = p.inUse >= p.capacity;
  return (
    <li className={cx('rounded-md border px-3.5 py-3', here ? 'border-line bg-white' : 'border-dashed border-edge')}>
      <div className="flex items-center gap-3">
        <Monogram name={p.name} off={!here} />
        <div className="min-w-0 flex-1">
          <b>{p.name}</b>
          <div className="text-sm text-soft">{here ? p.languages.map((l) => LANGUAGES[l]).join(', ') : p.awayUntil ? `Away until ${dayAndTimeIn(p.awayUntil, now)}` : 'Off shift'}</div>
        </div>
        <Menu label={`Shift for ${p.name}`} className="inline-flex size-9 items-center justify-center rounded-md text-soft hover:bg-well" trigger={<DotsThree size={20} weight="bold" aria-hidden />}
          items={here ? [{ label: 'Away for a while', note: 'Someone else covers, then students return', onPick: onAway }, { label: 'End shift now', note: 'No new students until back on shift', disabled: busy, onPick: () => shift(false, `${p.name} is off shift`) }] : [{ label: 'Back on shift', note: 'Takes back covered students', disabled: busy, onPick: () => shift(true, `${p.name} is back on shift`) }]} />
      </div>
      <div className="mt-2.5 flex items-center gap-3 text-sm">
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-leaf-tint" role="img" aria-label={`${p.inUse} of ${p.capacity} places in use`}><span className={cx('block h-full rounded-full', full ? 'bg-due' : 'bg-leaf')} style={{ width: `${Math.min(100, (p.inUse / p.capacity) * 100)}%` }} /></span>
        <span className="whitespace-nowrap">{p.inUse} of {p.capacity} places{full ? ', full' : ''}</span>
      </div>
      {(p.waiting > 0 || p.overdue > 0) && <div className="mt-1 text-sm text-due">{[p.waiting && `${p.waiting} waiting for a reply`, p.overdue && `${p.overdue} overdue`].filter(Boolean).join(', ')}</div>}
      {error && <p className="mt-1 text-sm text-stop" role="alert">{error.message}</p>}
    </li>
  );
}

function AwayDialog({ person, team, now, onClose }: { person: TeamPerson; team: TeamPerson[]; now: number; onClose: () => void }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const [until, setUntil] = useState<number | null>(() => quickTimes(now).at(-1) ?? null);
  const others = team.filter((p) => p.id !== person.id && p.onShift && !p.awayUntil);
  const [cover, setCover] = useState(others.toSorted((a, b) => b.capacity - b.inUse - (a.capacity - a.inUse))[0]?.id ?? '');
  const { busy, error, run } = useDo();
  const name = firstName(person.name);
  const save = () => void run(async () => {
    await api.post(`/people/${person.id}/shift`, { onShift: true, awayUntil: until });
    if (!cover || !person.inUse) return toast(`${person.name} is away. No new students until then.`);
    const { covered } = await api.post<{ covered: number }>(`/people/${person.id}/cover`, { to: cover, until });
    const left = person.inUse - covered;
    toast(`${team.find((p) => p.id === cover)?.name} covers ${plural(covered, 'student')}${left > 0 ? `. ${left} need someone who speaks their language` : ''}`);
  }).then((ok) => { void queries.invalidateQueries({ queryKey: ['team'] }); if (ok) onClose(); });
  return (
    <Dialog title={`${person.name} is away`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!until} onClick={save}>Save</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <When label="Back at" value={until} onChange={setUntil} now={now} />
      <Field label={`Who covers ${name}'s ${plural(person.inUse, 'student')}?`} hint={`They can read and write until ${name} is back. The students stay ${name}'s, so nobody has to hand them over twice.`}>
        {(id, by) => <select id={id} aria-describedby={by} className="field" value={cover} onChange={(e) => setCover(e.target.value)}><option value="">Nobody for now</option>{others.map((p) => <option key={p.id} value={p.id}>{p.name}, {plural(Math.max(0, p.capacity - p.inUse), 'free place')}</option>)}</select>}
      </Field>
    </Dialog>
  );
}
