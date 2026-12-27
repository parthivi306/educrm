import { MagnifyingGlass } from '@phosphor-icons/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { LANGUAGES, STAGES, STAGE_LABEL, type Stage } from '../../shared/domain.ts';
import { can, scopeFor } from '../../shared/policy.ts';
import { dayAndTime, duration } from '../../shared/time.ts';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Empty, Notice, Tag, cx } from '../../ui/kit.tsx';
import { courseName } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { ListedStudent } from '../lib/types.ts';
import { Record } from '../record/Record.tsx';

const FILTERS: Array<[string, string]> = [['', 'Open records'], ...STAGES.map((s) => [s, STAGE_LABEL[s]] as [string, string]), ['closed', 'Closed']];

/** Search inside one's own reach. Nobody, in any role, can list students outside it. */
export default function Students({ id }: { id?: string }) {
  const { api, me, base } = useSession();
  const [, go] = useLocation();
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  const [stage, setStage] = useState('');
  const now = useOfficeNow();
  // One letter finds half the office, so the search starts at two.
  useEffect(() => { const t = setTimeout(() => setAsked(q.trim().length > 1 ? q.trim() : ''), 300); return () => clearTimeout(t); }, [q]);
  const { data, error, refetch, isPlaceholderData } = useQuery({
    queryKey: ['students', asked, stage], placeholderData: keepPreviousData, enabled: !id,
    queryFn: () => api.get<{ now: number; students: ListedStudent[] }>(`/students?${new URLSearchParams({ q: asked, stage })}`),
  });
  if (id) return <Record key={id} id={id} onBack={() => go(`${base}/students`)} />;
  const team = scopeFor(me.role, 'student.list') === 'team';
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto max-w-[1040px]">
        <h1 className="text-xl">Students</h1>
        <p className="text-soft">{team ? `Everyone in the ${me.team} team.` : 'Everyone you help.'} A search finds closed records too.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <div className="relative w-full max-w-xs">
            <MagnifyingGlass size={16} className="pointer-events-none absolute top-[11px] left-3 text-soft" aria-hidden />
            <input type="search" aria-label="Search by name" placeholder="Search by name" className="field pl-9" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          </div>
          <select aria-label="Stage" className="field w-44" value={stage} onChange={(e) => setStage(e.target.value)}>{FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
        {error && !data ? <div className="mt-5"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div> : !data ? <Bones rows={6} className="px-0" /> : data.students.length === 0 ? (
          <Empty title={asked || stage ? 'No student matches' : 'No open records yet'}>{!asked && !stage ? 'New enquiries appear here as soon as somebody accepts them.' : asked ? `Nobody ${team ? 'in the team' : 'of yours'} is called “${asked}”.` : 'There is nobody at this stage.'}</Empty>
        ) : (
          <table className={cx('mt-4 w-full border-collapse transition-opacity', isPlaceholderData && 'opacity-60')}>
            <thead><tr className="border-b border-edge text-left text-sm text-soft"><th className="py-2 font-normal">Name</th><th className="py-2 font-normal max-sm:hidden">Course</th><th className="py-2 font-normal max-md:hidden">Language</th><th className="py-2 font-normal">Stage</th>{team && <th className="py-2 font-normal max-md:hidden">Counsellor</th>}<th className="py-2 text-right font-normal">Last activity</th></tr></thead>
            <tbody>
              {data.students.map((s) => (
                <tr key={s.id} className="cursor-pointer border-b border-line transition-colors hover:bg-white" onClick={() => go(`${base}/students/${s.id}`)}>
                  <td className="py-2.5 pr-3"><button type="button" className="text-left font-[600]" onClick={(e) => { e.stopPropagation(); go(`${base}/students/${s.id}`); }}>{s.name}</button>{s.waitingSince && <div className="text-sm text-due">Waiting {duration(now - s.waitingSince)}</div>}</td>
                  <td className="py-2.5 pr-3 max-sm:hidden">{courseName(s.course)}</td>
                  <td className="py-2.5 pr-3 max-md:hidden">{LANGUAGES[s.language]}</td>
                  <td className="py-2.5 pr-3"><Tag tone={s.stage === 'enrolled' || s.stage === 'applying' ? 'good' : 'plain'}>{STAGE_LABEL[s.stage as Stage]}</Tag></td>
                  {team && <td className="py-2.5 pr-3 max-md:hidden">{s.owner ?? <span className="text-due">Nobody yet</span>}</td>}
                  <td className="py-2.5 text-right text-sm whitespace-nowrap text-soft">{dayAndTime(s.lastAt, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-5 text-sm text-soft">{data?.students.length === 50 ? 'Showing the 50 most recent. Search by name to narrow it down. ' : ''}There is no export{can(me.role, 'student.export') ? '' : ', for any role'}. What a list shows is written to the activity log.</p>
      </div>
    </div>
  );
}
