import { ArrowRight, MagnifyingGlass } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { LANGUAGES, STAGES, STAGE_LABEL, STAGE_MEANING, STEP_KINDS, type Stage } from '../../shared/domain.ts';
import { can, scopeFor } from '../../shared/policy.ts';
import { clockTime, dayAndTime, dayName, duration } from '../../shared/time.ts';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Empty, Monogram, Notice, Tag, Wide, cx } from '../../ui/kit.tsx';
import { courseName, plural } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { BoardCard, ListedStudent, PipelineView } from '../lib/types.ts';
import { Record } from '../record/Record.tsx';

const FILTERS: Array<[string, string]> = [['', 'Open records'], ...STAGES.map((s) => [s, STAGE_LABEL[s]] as [string, string]), ['closed', 'Closed']];
type View = 'board' | 'list';

/** From enquiry to enrolment. Search stays inside one's own reach: nobody, in any role, can list students outside it. */
export default function Students({ id }: { id?: string }) {
  const { me, base } = useSession();
  const [, go] = useLocation();
  const [view, setView] = useState<View>(() => (innerWidth < 900 ? 'list' : 'board'));
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const [stage, setStage] = useState('');
  // One letter finds half the office, so the search starts at two.
  useEffect(() => { const t = setTimeout(() => setAsked(q.trim().length > 1 ? q.trim() : ''), 300); return () => clearTimeout(t); }, [q]);
  if (id) return <Record key={id} id={id} onBack={() => go(`${base}/students`)} />;
  const team = scopeFor(me.role, 'student.list') === 'team';
  // A name is looked for in every stage, closed records too, so the answer is always a list.
  const list = view === 'list' || !!asked;
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto max-w-[1280px]">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div><h1 className="text-xl">Pipeline</h1><p className="text-soft">{team ? `Everyone in the ${me.team} team` : 'Everyone you help'}, from enquiry to enrolment.</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <MagnifyingGlass size={16} className="pointer-events-none absolute top-[11px] left-3 text-soft" aria-hidden />
              <input type="search" aria-label="Search by name" placeholder="Search by name" className="field pl-9" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            {list && <select aria-label="Stage" className="field w-40" value={stage} onChange={(e) => setStage(e.target.value)}>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
            <div className="flex rounded-md border border-edge bg-white p-0.5" role="group" aria-label="Show as">{(['board', 'list'] as const).map((v) => <button key={v} type="button" aria-pressed={list ? v === 'list' : v === 'board'} onClick={() => { setView(v); if (v === 'board') { setQ(''); setAsked(''); setStage(''); } }} className={cx('min-h-8 rounded-sm px-3 text-sm', (list ? v === 'list' : v === 'board') ? 'bg-leaf text-white' : 'text-soft hover:text-ink')}>{v === 'board' ? 'Board' : 'List'}</button>)}</div>
          </div>
        </div>
        {list ? <List asked={asked} stage={stage} team={team} /> : <Board team={team} onStage={(s) => { setStage(s); setView('list'); }} />}
        <p className="mt-5 text-sm text-soft">There is no export{can(me.role, 'student.export') ? '' : ', for any role'}. What this page shows is written to the activity log.</p>
      </div>
    </div>
  );
}

// ── Five columns ──────────────────────────────────────────────────────────────

function Board({ team, onStage }: { team: boolean; onStage: (stage: string) => void }) {
  const { api, base, live } = useSession();
  const [, go] = useLocation();
  const now = useOfficeNow();
  const { data, error, refetch } = useQuery({ queryKey: ['pipeline'], queryFn: () => api.get<PipelineView>('/pipeline'), refetchInterval: live === 'live' ? false : 15_000 });
  if (error && !data) return <div className="mt-5"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={6} className="px-0" />;
  if (!data.stages.some((s) => s.count)) return <Empty title="No open records yet">New enquiries appear here as soon as somebody accepts them.</Empty>;
  return (
    <>
      <Wide label="Students by stage" className="mt-4 pb-2">
        <ol className="grid min-w-[900px] grid-cols-5 gap-3">
          {data.stages.map(({ stage, count, students }, i) => (
            <li key={stage} className="flex min-w-0 flex-col rounded-lg bg-well p-2.5" aria-label={`${STAGE_LABEL[stage]}, ${plural(count, 'student')}`}>
              <div className="px-1 pt-0.5 pb-2" title={STAGE_MEANING[stage]}>
                <span className="mb-2 flex gap-1" aria-hidden>{data.stages.map((s, j) => <span key={s.stage} className={cx('h-1 flex-1 rounded-full', j < i ? 'bg-leaf' : j === i ? 'bg-marigold' : 'bg-edge/60')} />)}</span>
                <h2 className="flex items-baseline justify-between text-base">{STAGE_LABEL[stage]}<span className="text-lg">{count}</span></h2>
              </div>
              <ul className="space-y-2">{students.map((s) => <li key={s.id}><Card s={s} stage={stage} team={team} now={now} onOpen={() => go(`${base}/students/${s.id}`)} /></li>)}</ul>
              {count === 0 && <p className="px-1 pb-2 text-sm text-soft">Nobody right now</p>}
              {count > students.length && <Button size="sm" kind="quiet" className="mt-2" onClick={() => onStage(stage)}>All {count} <ArrowRight size={14} aria-hidden /></Button>}
            </li>
          ))}
        </ol>
      </Wide>
      <p className="mt-2 text-sm text-soft">Nobody drags a card. A student moves when something really happened: a reply, a counselling outcome, an application, an enrolment.{data.rest > 0 && ` As of ${clockTime(data.now)}.`}</p>
    </>
  );
}

function Card({ s, stage, team, now, onOpen }: { s: BoardCard; stage: Stage; team: boolean; now: number; onOpen: () => void }) {
  const late = s.due !== null && s.due < now;
  return (
    <button type="button" onClick={onOpen} className="block w-full rounded-md border border-line bg-white px-3 py-2.5 text-left transition-colors hover:border-leaf">
      <b className="block truncate">{s.name}</b>
      <span className="block truncate text-sm text-soft">{courseName(s.course)}, {LANGUAGES[s.language]}</span>
      <span className={cx('mt-1 flex justify-between gap-2 text-sm', s.waitingSince || late ? 'font-[560] text-due' : 'text-soft')}>
        <span className="truncate">{s.waitingSince ? 'Waiting for a reply' : s.step ? (s.step === 'application' ? 'Application help' : STEP_KINDS[s.step]) : stage === 'enrolled' ? 'Enrolled' : 'No next step'}</span>
        <span className="shrink-0">{s.waitingSince ? duration(now - s.waitingSince) : s.due ? (dayName(s.due, now) === 'Today' ? clockTime(s.due) : dayName(s.due, now)) : ''}{!s.waitingSince && late && <span className="sr-only">, overdue</span>}</span>
      </span>
      {team && <span className="mt-1.5 flex items-center gap-1.5 text-sm text-soft">{s.owner ? <><Monogram name={s.owner} size={20} /><span className="truncate">{s.owner}</span></> : <span className="font-[560] text-due">Nobody yet</span>}</span>}
    </button>
  );
}

// ── The same as a list, with search and closed records ────────────────────────

function List({ asked, stage, team }: { asked: string; stage: string; team: boolean }) {
  const { api, base } = useSession();
  const [, go] = useLocation();
  const now = useOfficeNow();
  const { data, error, refetch, isPlaceholderData } = useQuery({
    queryKey: ['students', asked, stage], placeholderData: keepPreviousData,
    queryFn: () => api.get<{ now: number; students: ListedStudent[] }>(`/students?${new URLSearchParams({ q: asked, stage })}`),
  });
  if (error && !data) return <div className="mt-5"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={6} className="px-0" />;
  if (!data.students.length) return <Empty title={asked || stage ? 'No student matches' : 'No open records yet'}>{!asked && !stage ? 'New enquiries appear here as soon as somebody accepts them.' : asked ? `Nobody ${team ? 'in the team' : 'of yours'} is called “${asked}”. Closed records were searched too.` : 'There is nobody at this stage.'}</Empty>;
  return (
    <>
      <table className={cx('mt-4 w-full border-collapse transition-opacity', isPlaceholderData && 'opacity-60')}>
        <thead><tr className="border-b border-edge text-left text-sm text-soft"><th className="py-2 font-normal">Name</th><th className="py-2 font-normal max-sm:hidden">Course</th><th className="py-2 font-normal max-md:hidden">Language</th><th className="py-2 font-normal">Stage</th>{team && <th className="py-2 font-normal max-md:hidden">Counsellor</th>}<th className="py-2 text-right font-normal">Last activity</th></tr></thead>
        <tbody>
          {data.students.map((s) => (
            <tr key={s.id} className="cursor-pointer border-b border-line transition-colors hover:bg-white" onClick={() => go(`${base}/students/${s.id}`)}>
              <td className="py-2.5 pr-3"><button type="button" className="text-left font-[600]" onClick={(e) => { e.stopPropagation(); go(`${base}/students/${s.id}`); }}>{s.name}</button>{s.waitingSince && <div className="text-sm text-due">Waiting {duration(now - s.waitingSince)}</div>}</td>
              <td className="py-2.5 pr-3 max-sm:hidden">{courseName(s.course)}</td>
              <td className="py-2.5 pr-3 max-md:hidden">{LANGUAGES[s.language]}</td>
              <td className="py-2.5 pr-3"><Tag tone={s.stage === 'enrolled' || s.stage === 'applying' ? 'good' : 'plain'}>{STAGE_LABEL[s.stage]}</Tag></td>
              {team && <td className="py-2.5 pr-3 max-md:hidden">{s.owner ?? <span className="text-due">Nobody yet</span>}</td>}
              <td className="py-2.5 text-right text-sm whitespace-nowrap text-soft">{dayAndTime(s.lastAt, now)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.students.length === 50 && <p className="mt-4 text-sm text-soft">Showing the 50 most recent. Search by name to narrow it down.</p>}
    </>
  );
}
