import { ChartBar, ClipboardText, Compass, GraduationCap, IdentificationCard, ListChecks, ShieldCheck, SignOut, Student, UserPlus, UsersThree, type Icon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Redirect, Route, Switch, useLocation } from 'wouter';
import { ROLE_LABEL, can, type Action } from '../shared/policy.ts';
import { clockTime, isOpen, shortDay } from '../shared/time.ts';
import { useOfficeNow } from '../ui/clock.ts';
import { Mark } from '../ui/Mark.tsx';
import { Bones, Empty, LoadAgain, Menu, Monogram, Safe, cx, initials } from '../ui/kit.tsx';
import { clearDrafts } from './lib/drafts.ts';
import { GuideContext } from './lib/guide.ts';
import { CallProvider } from './lib/calls.tsx';
import { useSession } from './lib/session.tsx';
import { Today } from './pages/Today.tsx';
import { Unattended } from './Unattended.tsx';
import { Watermark } from './Watermark.tsx';

const Students = lazy(() => import('./pages/Students.tsx'));
const Team = lazy(() => import('./pages/Team.tsx'));
const Business = lazy(() => import('./pages/Business.tsx'));
const Programmes = lazy(() => import('./pages/Programmes.tsx'));
const Security = lazy(() => import('./pages/Security.tsx'));
const Access = lazy(() => import('./pages/Access.tsx'));
const Guide = lazy(() => import('./Guide.tsx'));

/** Each role sees only the pages it can use. The server refuses the rest whatever the menu shows. */
const PAGES: Array<{ path: string; label: string; icon: Icon; action: Action; /** Shows students by name. */ names?: true }> = [
  { path: '/today', label: 'Today', icon: ListChecks, action: 'today.read', names: true },
  { path: '/team', label: 'Team', icon: UsersThree, action: 'team.read', names: true },
  { path: '/students', label: 'Students', icon: Student, action: 'student.list', names: true },
  { path: '/business', label: 'Business', icon: ChartBar, action: 'business.read' },
  { path: '/programmes', label: 'Programmes', icon: GraduationCap, action: 'programme.write' },
  { path: '/access', label: 'Access', icon: IdentificationCard, action: 'device.approve' },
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
  const page = (action: Action, node: ReactNode) => (can(me.role, action) ? node : <Empty title="This page belongs to another role">Your role is {ROLE_LABEL[me.role].toLowerCase()}. The server would refuse this too.</Empty>);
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
                    <Route path={`${base}/business`}>{page('business.read', <Business />)}</Route>
                    <Route path={`${base}/programmes`}>{page('programme.write', <Programmes />)}</Route>
                    <Route path={`${base}/security`}>{page('alert.read', <Security />)}</Route>
                    <Route path={`${base}/access`}>{page('device.approve', <Access />)}</Route>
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

function Rail({ pages, path, guide, onGuide }: { pages: typeof PAGES; path: string; guide: boolean; onGuide: () => void }) {
  const { me, base, api } = useSession();
  const queries = useQueryClient();
  const [, go] = useLocation();
  const signOut = async () => {
    await api.post('/signout').catch(() => undefined);
    queries.clear();
    clearDrafts();
    go(`/w/${api.workspace}`);
  };
  const item = 'flex min-w-14 flex-col items-center gap-0.5 rounded-md px-1 py-2 text-xs transition-colors';
  return (
    <nav aria-label="Main" className="order-last flex shrink-0 items-center gap-1 bg-rail px-2 py-1 text-rail-soft on-dark lg:order-first lg:w-[84px] lg:flex-col lg:px-1.5 lg:py-3">
      <a href={me.demo ? '/' : `${base}${pages[0]!.path}`} className="hidden lg:mb-3 lg:block" aria-label="EduCRM start page"><Mark size={34} /></a>
      {pages.map(({ path: p, label, icon: PageIcon }) => {
        const on = path.startsWith(`${base}${p}`);
        return (
          <a key={p} href={`${base}${p}`} aria-current={on ? 'page' : undefined} onClick={(e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); go(`${base}${p}`); }} className={cx(item, 'lg:w-full', on ? 'bg-white/14 text-white' : 'hover:bg-white/8 hover:text-white')}>
            <PageIcon size={22} weight={on ? 'fill' : 'regular'} aria-hidden />{label}
          </a>
        );
      })}
      <div className="ml-auto flex items-center gap-1 lg:mt-auto lg:ml-0 lg:w-full lg:flex-col lg:gap-2">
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

/** Always in view: where this screen may be used, whether it is live, and what time the office thinks it is. */
function Strip() {
  const { me, live } = useSession();
  const now = useOfficeNow(5_000);
  const shifted = me.demo && Math.abs(me.clockOffset) > 60_000;
  return (
    <header className="flex h-8 shrink-0 items-center gap-x-4 overflow-hidden border-b border-line bg-well px-4 text-sm whitespace-nowrap text-soft max-sm:gap-x-3 max-sm:text-xs sm:px-5">
      <span className="flex items-center gap-1.5" title="This browser and this network are checked on every request"><ShieldCheck size={15} weight="fill" className="text-leaf" aria-hidden /> <span><span className="max-sm:hidden">Registered browser on </span>{me.network}</span></span>
      {me.demo && <span className="hidden items-center gap-1.5 md:flex"><ClipboardText size={15} aria-hidden /> Test workspace, made-up students</span>}
      <span className="ml-auto" title={shifted ? 'This test workspace runs on its own office clock, so it is open whenever you visit' : 'Office time, IST'}>{shifted && <span className="max-sm:hidden">Test clock </span>}{shortDay(now)}, {clockTime(now)}{!isOpen(now) && ', office shut'}</span>
      <span role="status" className={cx('flex items-center gap-1.5', live === 'paused' && 'font-[560] text-due')}>
        <span className={cx('size-2 rounded-full', live === 'live' ? 'bg-leaf' : 'animate-pulse-slow bg-marigold')} aria-hidden />
        {live === 'live' ? 'Live' : live === 'connecting' ? 'Connecting' : 'Reconnecting. Checking every 15 s'}
      </span>
    </header>
  );
}
