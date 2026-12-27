import { ChartBar, Compass, GraduationCap, IdentificationCard, Kanban, ListChecks, ShieldCheck, SignOut, Tray, UserCheck, UserPlus, UsersThree, type Icon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Redirect, Route, Switch, useLocation } from 'wouter';
import { ROLES, ROLE_LABEL, can, type Action } from '../shared/policy.ts';
import { clockTime, isOpen, shortDay } from '../shared/time.ts';
import { useOfficeNow } from '../ui/clock.ts';
import { Mark } from '../ui/Mark.tsx';
import { ApiError, Bones, Button, LoadAgain, Menu, Monogram, Safe, cx, initials, useToast } from '../ui/kit.tsx';
import { listed, plural } from '../ui/words.ts';
import { usePeople } from './Asks.tsx';
import { Denied } from './Denied.tsx';
import { clearDrafts } from './lib/drafts.ts';
import { GuideContext } from './lib/guide.ts';
import { CallProvider } from './lib/calls.tsx';
import { doorOf, seatOf } from './lib/seat.ts';
import { useSession } from './lib/session.tsx';
import { PARTS, nameThisTab, openAs, openStudentPage } from './lib/windows.ts';
import { Today } from './pages/Today.tsx';
import { Unattended } from './Unattended.tsx';
import { Watermark } from './Watermark.tsx';

const Students = lazy(() => import('./pages/Students.tsx'));
const Team = lazy(() => import('./pages/Team.tsx'));
const Enquiries = lazy(() => import('./pages/Enquiries.tsx'));
const Colleagues = lazy(() => import('./pages/Colleagues.tsx'));
const Business = lazy(() => import('./pages/Business.tsx'));
const Programmes = lazy(() => import('./pages/Programmes.tsx'));
const Security = lazy(() => import('./pages/Security.tsx'));
const Access = lazy(() => import('./pages/Access.tsx'));
const Guide = lazy(() => import('./Guide.tsx'));

/** Each role sees only the pages it can use. The server refuses the rest whatever the menu shows. */
const PAGES: Array<{ path: string; label: string; icon: Icon; action: Action; /** Shows students by name. */ names?: true }> = [
  { path: '/today', label: 'Today', icon: ListChecks, action: 'today.read', names: true },
  { path: '/team', label: 'Team', icon: UsersThree, action: 'team.read', names: true },
  { path: '/enquiries', label: 'Enquiries', icon: Tray, action: 'team.read', names: true },
  { path: '/students', label: 'Pipeline', icon: Kanban, action: 'student.list', names: true },
  { path: '/business', label: 'Business', icon: ChartBar, action: 'business.read' },
  { path: '/people', label: 'People', icon: UserCheck, action: 'people.read' },
  { path: '/access', label: 'Access', icon: IdentificationCard, action: 'device.read' },
  { path: '/programmes', label: 'Programmes', icon: GraduationCap, action: 'programme.write' },
  { path: '/security', label: 'Security', icon: ShieldCheck, action: 'alert.read' },
];

export function Shell() {
  const { me, base } = useSession();
  const [path] = useLocation();
  const pages = PAGES.filter((p) => can(me.role, p.action));
  const home = `${base}${pages[0]!.path}`;
  const [guide, setGuide] = useState(false);
  const openGuide = useCallback(() => setGuide(true), []);
  // Names never go into a page title: titles stay in the browser history. Today sets its own, with the number waiting.
  const here = pages.find((p) => path.startsWith(`${base}${p.path}`));
  const title = here?.label;
  useEffect(() => { if (title && title !== 'Today') document.title = `${title} · EduCRM`; }, [title]);
  useEffect(() => { if (me.demo) nameThisTab(me.workspace, me.id); }, [me]);
  const page = (action: Action, node: ReactNode) => (can(me.role, action) ? node : <OtherRole key={path} action={action} home={home} />);
  return (
    <CallProvider>
      <Unattended />
      <div className="fixed inset-0 flex flex-col overflow-clip lg:flex-row">
        <Rail pages={pages} path={path} guide={guide} onGuide={() => setGuide(!guide)} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Strip />
          <div className="flex min-h-0 flex-1">
            <main className="min-h-0 min-w-0 flex-1" id="main">
              <GuideContext value={me.demo && !guide ? openGuide : null}>
                <Safe at={path} instead={<LoadAgain />}><Suspense fallback={<Bones rows={6} className="p-6" />}>
                  <Switch>
                    <Route path={`${base}/today`}>{page('today.read', <Today />)}</Route>
                    <Route path={`${base}/today/:id`}>{(p) => page('today.read', <Today id={p.id} />)}</Route>
                    <Route path={`${base}/students`}>{page('student.list', <Students />)}</Route>
                    <Route path={`${base}/students/:id`}>{(p) => page('student.read', <Students id={p.id} />)}</Route>
                    <Route path={`${base}/team`}>{page('team.read', <Team />)}</Route>
                    <Route path={`${base}/team/:id`}>{(p) => page('team.read', <Team id={p.id} />)}</Route>
                    <Route path={`${base}/enquiries`}>{page('team.read', <Enquiries />)}</Route>
                    <Route path={`${base}/people`}>{page('people.read', <Colleagues />)}</Route>
                    <Route path={`${base}/business`}>{page('business.read', <Business />)}</Route>
                    <Route path={`${base}/programmes`}>{page('programme.write', <Programmes />)}</Route>
                    <Route path={`${base}/security`}>{page('alert.read', <Security />)}</Route>
                    <Route path={`${base}/access`}>{page('device.read', <Access />)}</Route>
                    <Route><Redirect to={home} replace /></Route>
                  </Switch>
                </Suspense></Safe>
              </GuideContext>
            </main>
            {me.demo && guide && (
              <Safe instead={<aside aria-label="Guide for reviewers" className="fixed top-8 right-0 bottom-0 z-20 w-[min(372px,100vw)] border-l border-line bg-paper shadow-panel max-lg:bottom-[62px]"><LoadAgain /></aside>}>
                <Suspense fallback={null}><Guide onClose={() => setGuide(false)} /></Suspense>
              </Safe>
            )}
          </div>
        </div>
      </div>
      {here?.names && <Watermark />}
    </CallProvider>
  );
}

/** What each page asks the server for. */
const READS: Partial<Record<Action, string>> = { 'today.read': '/today', 'student.list': '/students', 'team.read': '/team', 'people.read': '/people', 'business.read': '/business', 'programme.write': '/programmes/all', 'alert.read': '/alerts', 'device.read': '/access' };
/**
 * Somebody typed the address of a page that isn't theirs, or was sent it. The page still asks the server,
 * so the refusal, the log entry and the alert are the server's own and not a drawing of them.
 */
function OtherRole({ action, home }: { action: Action; home: string }) {
  const { api, me } = useSession();
  const [, go] = useLocation();
  const [path] = useLocation();
  const [status, setStatus] = useState<number | null>(null);
  const read = action === 'student.read' ? `/students/${path.split('/').at(-1)}` : READS[action]!;
  useEffect(() => { void api.raw('GET', `/api/staff${read}`).then((answer) => setStatus(answer.status)).catch(() => setStatus(0)); }, [api, read]);
  const now = useOfficeNow();
  const whose = ROLES.filter((r) => can(r, action)).map((r) => ROLE_LABEL[r].replace(/^[MTC]/, (c) => c.toLowerCase()));
  return (
    <div className="scroll h-full px-5 py-8 sm:px-8">
      <div className="mx-auto max-w-[680px]">
        <Denied title={`This page is for the ${listed(whose).replace(' and ', ' and the ')}`} action={<Button kind="primary" onClick={() => go(home)}>Back to my work</Button>}
          facts={[['Signed in as', me.name], ['Role', ROLE_LABEL[me.role]], ['Time', clockTime(now)], ['Server’s answer', status === null ? 'Asking' : status === 403 ? '403, refused' : status || 'Not reached']]}
          recorded="This attempt is in the activity log, and the manager has an alert about it.">
          <p>Your role does not include it, and nothing from it was loaded. If your work has changed, ask your manager for the right role.</p>
        </Denied>
      </div>
    </div>
  );
}

function Rail({ pages, path, guide, onGuide }: { pages: typeof PAGES; path: string; guide: boolean; onGuide: () => void }) {
  const { me, base, api } = useSession();
  const queries = useQueryClient();
  const [, go] = useLocation();
  const asks = usePeople().data?.asks.length ?? 0;
  const signOut = async () => {
    await api.post('/signout').catch(() => undefined);
    queries.clear();
    clearDrafts();
    go(doorOf(api.workspace, seatOf(api.sid)));
  };
  const item = 'relative flex min-w-14 shrink-0 flex-col items-center gap-0.5 rounded-md px-1 py-2 text-xs transition-colors';
  return (
    <nav aria-label="Main" className="order-last flex shrink-0 items-center gap-1 bg-rail px-2 py-1 text-rail-soft on-dark lg:order-first lg:w-[84px] lg:flex-col lg:px-1.5 lg:py-3">
      <a href={me.demo ? '/' : `${base}${pages[0]!.path}`} className="hidden lg:mb-3 lg:block" aria-label="EduCRM start page"><Mark size={34} /></a>
      {/* A phone has no room for five pages side by side, so they slide. */}
      <div className="flex min-w-0 gap-1 max-lg:overflow-x-auto max-lg:[scrollbar-width:none] lg:contents">{pages.map(({ path: p, label, icon: PageIcon }) => {
        const on = path.startsWith(`${base}${p}`);
        return (
          <a key={p} href={`${base}${p}`} aria-current={on ? 'page' : undefined} onClick={(e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); go(`${base}${p}`); }} className={cx(item, 'lg:w-full', on ? 'bg-white/14 text-white' : 'hover:bg-white/8 hover:text-white')}>
            <PageIcon size={22} weight={on ? 'fill' : 'regular'} aria-hidden />{label}
            {p === '/people' && asks > 0 && <span className="absolute top-1 left-1/2 ml-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-marigold px-1 font-[600] text-rail"><span aria-hidden>{asks}</span><span className="sr-only">, {plural(asks, 'person waits', 'people wait')} for a yes</span></span>}
          </a>
        );
      })}</div>
      <div className="ml-auto flex shrink-0 items-center gap-1 lg:mt-auto lg:ml-0 lg:w-full lg:flex-col lg:gap-2">
        {me.demo && <button type="button" onClick={onGuide} aria-pressed={guide} className={cx(item, 'lg:w-full', guide ? 'bg-marigold text-rail' : 'text-marigold hover:bg-white/8')}><Compass size={22} weight={guide ? 'fill' : 'regular'} aria-hidden />Guide</button>}
        <div className="[&_[role=menu]]:bottom-full [&_[role=menu]]:mb-1 lg:[&_[role=menu]]:bottom-0 lg:[&_[role=menu]]:left-full lg:[&_[role=menu]]:mb-0 lg:[&_[role=menu]]:ml-2 [&_[role=menu]]:text-ink">
          <Menu label={`${initials(me.name)}, account of ${me.name}, ${ROLE_LABEL[me.role]}`} hint={`${me.name}, ${ROLE_LABEL[me.role]}`} align="right" className="rounded-md" trigger={<Monogram name={me.name} className="bg-marigold text-rail" size={38} />}
            items={[
              { label: <b>{me.name}</b>, note: `${ROLE_LABEL[me.role]}${me.team ? `, ${me.team}` : ''}`, disabled: true, onPick: () => undefined },
              null,
              ...(me.demo ? [{ label: 'Open another role in a new tab', icon: <UserPlus size={18} />, note: 'Both stay signed in', onPick: () => void window.open(`/w/${api.workspace}`, '_blank', 'noopener') }] : []),
              { label: 'Sign out', icon: <SignOut size={18} />, onPick: () => void signOut() },
            ]} />
        </div>
      </div>
    </nav>
  );
}

/** For whoever is judging: every part of the story is one click away, each in a window of its own. */
function Parts() {
  const { api, me } = useSession();
  const [path] = useLocation();
  const toast = useToast();
  const blocked = () => toast('Your browser blocked the window. Allow pop-ups for this address, then press again.', 'stop');
  // Whoever is open on the screen, or Aarav.
  const student = /\/(?:today|students|team)\/([^/]+)$/.exec(path)?.[1] ?? null;
  const part = 'rounded-sm px-2 py-0.5 text-leaf hover:bg-leaf-tint';
  return (
    <nav aria-label="Try another role" className="hidden items-center gap-1 min-[1120px]:flex">
      <span className="mr-1">Test workspace. Try it as</span>
      {PARTS.map((p) => p.role === me.role && p.login === me.id
        ? <span key={p.login} aria-current="true" className="rounded-sm bg-leaf px-2 py-0.5 font-[560] text-white" title={`${p.name}, this tab`}>{p.label}</span>
        : <button key={p.login} type="button" className={part} title={`${p.name}, in a tab of its own`} onClick={() => { if (!openAs(api.workspace, p.login)) blocked(); }}>{p.label}</button>)}
      <button type="button" className={part} title="The student's private page, in a second window" onClick={() => void openStudentPage(api, student).then((link) => { if (link) blocked(); }, (e) => toast(e instanceof ApiError ? e.message : 'The page could not be opened. Please try again.', 'stop'))}>Student</button>
    </nav>
  );
}

/** Always in view: where this screen may be used, whether it is live, and what time the office thinks it is. */
function Strip() {
  const { me, live } = useSession();
  const now = useOfficeNow(5_000);
  const shifted = me.demo && Math.abs(me.clockOffset) > 60_000;
  return (
    <header className="flex h-8 shrink-0 items-center gap-x-4 overflow-hidden border-b border-line bg-well px-4 text-sm whitespace-nowrap text-soft max-sm:gap-x-3 max-sm:text-xs sm:px-5">
      <span className="flex items-center gap-1.5" title="This browser and this network are checked on every request"><ShieldCheck size={15} weight="fill" className="text-leaf" aria-hidden /> <span><span className="max-sm:hidden">Registered browser on </span>{me.network}</span></span>
      {me.demo && <Parts />}
      <span className="ml-auto" title={shifted ? 'This test workspace runs on its own office clock, so it is open whenever you visit' : 'Office time, IST'}>{shifted && <span className="max-sm:hidden">Test clock </span>}{shortDay(now)}, {clockTime(now)}{!isOpen(now) && ', office shut'}</span>
      <span role="status" className={cx('flex items-center gap-1.5', live === 'paused' && 'font-[560] text-due')}>
        <span className={cx('size-2 rounded-full', live === 'live' ? 'bg-leaf' : 'animate-pulse-slow bg-marigold')} aria-hidden />
        {live === 'live' ? 'Live' : live === 'connecting' ? 'Connecting' : 'Reconnecting. Checking every 15 s'}
      </span>
    </header>
  );
}
