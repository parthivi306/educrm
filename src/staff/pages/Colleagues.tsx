import { ArrowRight, CheckCircle, DotsThree, LockKey, SealCheck } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { LANGUAGES } from '../../shared/domain.ts';
import { RIGHTS, ROLES, ROLE_LABEL, can, scopeFor, type Role } from '../../shared/policy.ts';
import { dayAndTimeIn } from '../../shared/time.ts';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Menu, Monogram, Notice, Wide, cx, useDo, useToast } from '../../ui/kit.tsx';
import { firstName, listed, plural } from '../../ui/words.ts';
import { usePeople } from '../Asks.tsx';
import { useSession } from '../lib/session.tsx';
import { Tabs } from '../Tabs.tsx';
import type { PersonAsk, PersonRow } from '../lib/types.ts';
import { WhyDialog } from './Security.tsx';
import { SEES } from './people.tsx';

/** The manager's and the team lead's question: who may work here, and who may not any more? */
export default function Colleagues() {
  const { api, me, base, live } = useSession();
  const [, go] = useLocation();
  const queries = useQueryClient();
  const toast = useToast();
  const { data, error, refetch } = usePeople(live === 'live' ? 60_000 : 15_000);
  const opened = useQuery({ queryKey: ['people', 'opened'], queryFn: () => api.get<{ opened: { [person: string]: number } }>('/people/opened') }).data?.opened;
  const [asking, setAsking] = useState<{ person: PersonRow; what: 'stop' | 'out' } | null>(null);
  const [view, setView] = useState<'people' | 'rights'>('people');
  const act = useDo();
  if (error && !data) return <div className="p-8"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={7} className="p-8" />;
  const team = scopeFor(me.role, 'people.read') === 'team';
  const send = (path: string, body: unknown, said: string) => void act.run(() => api.post(path, body)).then((ok) => { void queries.invalidateQueries(); if (ok) toast(said); });
  const groups = [...new Set(data.people.map((p) => p.team))];
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto max-w-[1080px]">
        <h1 className="text-xl">{data.asks.length ? `${plural(data.asks.length, 'person', 'people')} ${data.asks.length === 1 ? 'waits' : 'wait'} for your yes` : 'Nobody is waiting for your yes'}</h1>
        <p className="text-soft">IT prepares an account, but can't open it. {team ? 'For a counsellor of your team, you or a manager says yes.' : 'A manager says yes, or for a counsellor the team lead.'} Stopping somebody works at once.</p>
        {act.error && <div className="mt-3"><Notice tone="stop">{act.error.message}</Notice></div>}
        {data.asks.length > 0 && (
          <ul className="mt-4 grid gap-3 min-[1000px]:grid-cols-2">
            {data.asks.map((a) => <Ask key={`${a.id}${a.at}`} a={a} busy={act.busy} onAnswer={(yes) => send(`/people/${a.id}/answer`, { at: a.at, yes }, yes ? (a.why === 'role' ? `Done. ${firstName(a.name)} signs in again and has the new role.` : `${a.name} can sign in now`) : a.why === 'role' ? 'Refused. Nothing changes.' : `Refused. ${a.name} can't sign in.`)} />)}
          </ul>
        )}

        <div className="mt-6"><Tabs label="People" now={view} onPick={setView} tabs={[['people', team ? `Counsellors of the ${me.team} team` : 'Everybody with an account'], ['rights', 'What each role may do']]} /></div>
        {view === 'rights' ? <Rights /> : <table className="mt-2 w-full border-collapse">
          <thead><tr className="border-b border-edge text-left text-sm text-soft"><th className="py-2 pr-3 font-normal">Name</th><th className="py-2 pr-3 font-normal max-sm:hidden">Access</th><th className="py-2 pr-3 text-right font-normal max-md:hidden">Students</th><th className="py-2 pr-6 text-right font-normal max-md:hidden">Records opened today</th><th className="py-2"><span className="sr-only">Change access</span></th></tr></thead>
          {groups.map((group) => (
            <tbody key={group ?? ''}>
              {!team && <tr><th colSpan={5} scope="rowgroup" className="pt-4 pb-1 text-left text-sm font-[560] text-soft">{group ? `${group} team` : 'Whole business'}</th></tr>}
              {data.people.filter((p) => p.team === group).map((p) => (
                <tr key={p.id} className="border-b border-line">
                  <td className="py-2.5 pr-3"><div className="flex items-center gap-3"><Monogram name={p.name} off={!p.on} /><div className="min-w-0"><b className={cx(!p.on && 'text-soft')}>{p.name}</b><div className="text-sm text-soft">{ROLE_LABEL[p.role]}<span className="sm:hidden">, {STATE(p).words.toLowerCase()}</span></div></div></div></td>
                  <td className="py-2.5 pr-3 max-sm:hidden"><State p={p} /></td>
                  <td className="py-2.5 pr-3 text-right max-md:hidden">{p.places === null ? '' : `${p.students} of ${p.places} places`}</td>
                  <td className="py-2.5 pr-6 text-right max-md:hidden">{p.role !== 'counsellor' && p.role !== 'lead' ? '' : !opened ? '' : can(me.role, 'audit.read') && opened[p.id] ? <button type="button" className="text-leaf underline" aria-label={`${opened[p.id]} records opened by ${p.name} today. Show them in the log`} onClick={() => go(`${base}/security?person=${p.id}`)}>{opened[p.id]}</button> : (opened[p.id] ?? 0)}</td>
                  <td className="py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      {p.id === me.id ? <span className="px-2.5 text-sm text-soft">You</span> : p.on ? <Button size="sm" kind="quiet" aria-label={`Stop access for ${p.name}`} onClick={() => setAsking({ person: p, what: 'stop' })}>Stop access</Button> : <Button size="sm" aria-label={`Give access back to ${p.name}`} disabled={act.busy} onClick={() => send(`/people/${p.id}/reopen`, {}, p.started ? `${p.name} can sign in again` : `${p.name} can sign in once IT has given out a new start code`)}>Give access back</Button>}
                      {can(me.role, 'access.revoke') && p.id !== me.id && <Menu label={`More about ${p.name}`} className="inline-flex size-9 items-center justify-center rounded-md text-soft hover:bg-well" trigger={<DotsThree size={20} weight="bold" aria-hidden />} items={[
                        { label: 'Sign out everywhere', note: 'They can sign in again', disabled: !p.here, onPick: () => setAsking({ person: p, what: 'out' }) },
                        ...(can(me.role, 'audit.read') ? [{ label: 'See the activity', note: 'Everything by and about this account', onPick: () => go(`${base}/security?person=${p.id}`) }] : []),
                      ]} />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>}
      </div>
      {asking && <WhyDialog onClose={() => setAsking(null)} field="why" danger
        title={asking.what === 'stop' ? `Stop access for ${asking.person.name}?` : `Sign ${asking.person.name} out everywhere?`}
        text={asking.what === 'out' ? 'Their screens are cleared at once. They can sign in again from a registered browser.' : `Every open screen is cleared at once, and signing in is refused.${asking.person.students ? ` The team lead then shares out ${plural(asking.person.students, 'student')}.` : ''}`}
        path={`/people/${asking.person.id}/${asking.what === 'stop' ? 'stop' : 'end-sessions'}`} action={asking.what === 'stop' ? 'Stop access' : 'Sign out'} />}
    </div>
  );
}

const STATE = (p: PersonRow): { words: string; tone: string; dot: string } =>
  !p.on ? { words: 'Stopped', tone: 'text-stop', dot: 'bg-stop' }
    : !p.started ? { words: 'Has not started yet', tone: 'text-soft', dot: 'bg-edge' }
    : p.here ? { words: 'Signed in now', tone: 'text-leaf', dot: 'bg-leaf' } : { words: 'Can sign in', tone: 'text-soft', dot: 'bg-edge' };
function State({ p }: { p: PersonRow }) {
  const s = STATE(p);
  return <span className={cx('inline-flex items-center gap-2', s.tone)}><span className={cx('size-2 rounded-full', s.dot)} aria-hidden />{s.words}{p.on && p.started && p.role === 'counsellor' && p.away && <span className="text-sm text-soft">, off shift</span>}</span>;
}

/** One decision, with everything needed to make it. */
function Ask({ a, busy, onAnswer }: { a: PersonAsk; busy: boolean; onAnswer: (yes: boolean) => void }) {
  const now = useOfficeNow();
  const role = (r: Role, team: string | null) => `${ROLE_LABEL[r]}${team ? `, ${team}` : ''}`;
  return (
    <li className="flex flex-col gap-3 rounded-lg border border-due-line bg-white p-4 shadow-lift">
      <div className="flex items-start gap-3">
        <Monogram name={a.name} size={40} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg">{a.name}</h2>
          <p>{a.was ? <span className="inline-flex flex-wrap items-center gap-x-1.5">{role(a.was.role, a.was.team)} <ArrowRight size={14} className="text-due" aria-label="becomes" /> <b>{role(a.role, a.team)}</b></span> : `${a.why === 'back' ? 'Access was stopped. ' : 'New '}${a.why === 'back' ? role(a.role, a.team) : role(a.role, a.team).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`}</p>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-sm">
        <dt className="text-soft">Would see</dt><dd>{SEES[a.role]}</dd>
        {(a.role === 'counsellor' || a.role === 'lead') && <><dt className="text-soft">Speaks</dt><dd>{listed(a.languages.map((l) => LANGUAGES[l]))}</dd></>}
        <dt className="text-soft">Asked by</dt><dd>{a.by}, {dayAndTimeIn(a.at, now)}</dd>
      </dl>
      <div className="mt-auto flex gap-2">
        <Button kind="primary" disabled={busy} icon={<CheckCircle size={18} aria-hidden />} aria-label={`Approve ${a.name}`} onClick={() => onAnswer(true)}>Approve</Button>
        <Button disabled={busy} aria-label={`Refuse ${a.name}`} onClick={() => onAnswer(false)}>Refuse</Button>
      </div>
    </li>
  );
}

const REACH = { own: 'Their own', team: 'Their team', all: 'Yes' } as const;
/** Written from the same table the server decides by, so the page can't promise anything else. */
function Rights() {
  const { me } = useSession();
  return (
    <div className="mt-4">
      <h2 className="sr-only">What each role may do</h2>
      <p className="flex items-center gap-2 text-soft"><SealCheck size={20} className="text-leaf" aria-hidden /> The server decides by this table on every request, whatever a screen shows.</p>
      <Wide label="What each role may do" className="mt-2">
        <table className="w-full min-w-[680px] border-collapse">
          <thead><tr className="border-b border-edge text-left text-sm text-soft"><th className="py-2 pr-3 font-normal">Action</th>{ROLES.map((r) => <th key={r} className={cx('w-[15%] py-2 pr-3', r === me.role ? 'font-[600] text-ink' : 'font-normal')}>{ROLE_LABEL[r]}</th>)}</tr></thead>
          {RIGHTS.map((group) => (
            <tbody key={group.title}>
              <tr><th colSpan={5} scope="rowgroup" className="pt-4 pb-1 text-left text-sm font-[560] text-soft">{group.title}</th></tr>
              {group.lines.map(([action, text]) => (
                <tr key={action} className="border-b border-line">
                  <th scope="row" className="py-2 pr-3 text-left font-normal">{text}</th>
                  {ROLES.some((r) => can(r, action)) ? ROLES.map((r) => { const scope = scopeFor(r, action); return <td key={r} className={cx('py-2 pr-3', scope ? 'text-leaf-dark' : 'text-faint', scope && r === me.role && 'font-[600]')}>{scope ? REACH[scope] : 'No'}</td>; })
                    : <td colSpan={4} className="py-2 font-[600] text-stop"><span className="inline-flex items-center gap-1.5"><LockKey size={15} weight="fill" aria-hidden /> Nobody, in any role</span></td>}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </Wide>
    </div>
  );
}
