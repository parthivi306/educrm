import { Browser, CheckCircle, Fingerprint, IdentificationBadge, Keyhole, WifiHigh } from '@phosphor-icons/react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useSearch } from 'wouter';
import { MIN_PASSWORD, passwordProblem } from '../../shared/password.ts';
import { ROLE_LABEL, type Role } from '../../shared/policy.ts';
import { dayAndTime } from '../../shared/time.ts';
import { setOfficeTime, useOfficeNow } from '../../ui/clock.ts';
import { ApiError, Bones, Button, Field, Monogram, Notice, cx, useDo } from '../../ui/kit.tsx';
import { Mark } from '../../ui/Mark.tsx';
import { Denied, requestRef } from '../Denied.tsx';
import type { Access, StaffApi } from '../lib/api.ts';
import { forgetIdentity, type Seat } from '../lib/identity.ts';
import { arrive, openerOf, rememberSeat, seatAt, setUpIt, whenDecided } from '../lib/seat.ts';
import { nameThisTab, openAs } from '../lib/windows.ts';

interface Info {
  demo: boolean;
  now: number;
  password?: string;
  /** `own`: chose a password of their own, so the printed one does not work for them. */
  people?: Array<{ id: string; name: string; login: string; role: Role; team: string | null; own: boolean }>;
}
interface Ticket { ticket: string; name: string; role: Role; hasPasskey: boolean }

const TOUR = ['priya', 'neha', 'arjun', 'rahul'];
const DUTY: Record<Role, string> = { counsellor: 'Helps students', lead: 'Runs the team, approves counsellors', manager: 'Approves people, sees figures and the log', it: 'Approves browsers, prepares accounts' };

export function Door({ workspace }: { workspace: string }) {
  const search = useSearch();
  const seat = seatAt(workspace, search);
  const as = new URLSearchParams(search).get('as');
  // IT sits at another computer than everybody else, so the page starts afresh with the other key.
  return <At key={`${seat} ${as}`} workspace={workspace} seat={seat} as={as} />;
}

function At({ workspace, seat, as }: { workspace: string; seat: Seat; as: string | null }) {
  const [, go] = useLocation();
  useEffect(() => { document.title = 'Sign in · EduCRM'; }, []);
  const [api, setApi] = useState<StaffApi | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [problem, setProblem] = useState<ApiError | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const { api: client, access: seen } = await arrive(workspace, seat);
        // The provider switched to another address in the middle of signing in, so step 2 opens again.
        client.onLost = () => void client.open<Access>('/open/browser').then((again) => { if (current) setAccess(again); }).catch(() => undefined);
        const about = await client.open<Info>('/open/info');
        if (!current) return;
        setOfficeTime(about.now);
        localStorage.setItem('last-workspace', workspace);
        // Then the role switch finds this tab again, also while it waits.
        if (about.demo && as) nameThisTab(workspace, as);
        setApi(client);
        setInfo(about);
        setAccess(seen);
        setProblem(null);
      } catch (e) {
        if (current) setProblem(e instanceof ApiError ? e : new ApiError(0, 'fault', 'This page could not start. Please reload it.'));
      }
    })();
    return () => { current = false; };
  }, [workspace, seat, as, round]);

  const check = useCallback(async () => {
    if (api) setAccess(await api.open<Access>('/open/browser'));
  }, [api]);
  const ready = access?.browser?.status === 'approved' && access.network.approved;
  // Somebody in IT may be approving this browser from another desk, so this page looks again while it is in view.
  useEffect(() => {
    if (!api || ready) return;
    const look = () => void check().catch(() => undefined);
    const inView = () => { if (!document.hidden) look(); };
    const timer = setInterval(inView, 4_000);
    document.addEventListener('visibilitychange', inView);
    const quiet = whenDecided(look);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', inView); quiet(); };
  }, [api, ready, check]);

  if (problem)
    return (
      <Frame>
        <Notice tone="stop" title={problem.code === 'no_workspace' ? 'This workspace has ended' : 'This page could not start'} action={
          problem.code === 'no_workspace' ? <Button kind="primary" onClick={() => go('/')}>Open a new one</Button> : <Button onClick={() => setRound(round + 1)}>Try again</Button>
        }>{problem.message}</Notice>
      </Frame>
    );
  if (!api || !info || !access) return <Frame><Bones rows={5} className="p-0" /></Frame>;
  if (!ready)
    return (
      <Frame wide>
        <Refused workspace={workspace} seat={seat} demo={info.demo} api={api} access={access} onAccess={setAccess} onAgain={() => void forgetIdentity(workspace, seat).then(() => setRound(round + 1))} />
      </Frame>
    );

  const browser = access.browser!;
  return (
    <Frame>
      <h1 className="text-xl">Three checks before any student record opens</h1>
      <p className="mt-1 text-soft">A password alone opens nothing. All three are checked again on every request.</p>
      <ol className="mt-6 space-y-3">
        <Step n={1} icon={<Browser size={22} />} title="This browser" done doneText={`${browser.label}, registered to the office`} />
        <Step n={2} icon={<WifiHigh size={22} />} title="This network" done doneText={`${access.network.address === 'this computer' ? 'This computer' : access.network.address}, approved as an office network`} />
        <Step n={3} icon={<IdentificationBadge size={22} />} title="You" done={false} doneText="">
          {/* Replaced and not added, so that Back doesn't sign the same person in again. */}
          <SignIn api={api} info={info} seat={seat} as={as} onDone={(sid) => { rememberSeat(sid, seat); go(`/w/${workspace}/${sid}`, { replace: !!location.search }); }} />
        </Step>
      </ol>
    </Frame>
  );
}

/** Copies at once, inside the click. The newer way needs the page in front, and the next tab is opening already. */
function copyNow(text: string): void {
  const box = Object.assign(document.createElement('textarea'), { value: text });
  document.body.append(box);
  box.focus();
  box.select();
  try { document.execCommand('copy'); } catch { /* Then they type it. */ }
  box.remove();
}

/** What everybody sees until IT has said yes. The page carries on by itself afterwards. */
function Refused({ workspace, seat, demo, api, access, onAccess, onAgain }: { workspace: string; seat: Seat; demo: boolean; api: StaffApi; access: Access; onAccess: (a: Access) => void; onAgain: () => void }) {
  const [, go] = useLocation();
  const now = useOfficeNow();
  const { busy, error, run } = useDo();
  const b = access.browser!;
  const number = `${b.confirm.slice(0, 3)} ${b.confirm.slice(3)}`;
  // The browser that opened a test workspace also holds the IT approver's own key. No other computer does.
  const it = demo && !!openerOf(workspace);
  const toIt = () => {
    if (b.status === 'pending') copyNow(b.confirm);
    if (!openAs(workspace, 'rahul')) go(`/w/${workspace}?as=rahul`);
  };
  const facts: Array<[string, ReactNode]> = [['Request', requestRef(b.id)], [b.status === 'pending' ? 'Asked' : 'First asked', dayAndTime(b.askedAt, now)], ['Browser', b.label], ['Connection', access.network.address === 'this computer' ? 'This computer' : access.network.address]];
  if (b.status === 'revoked')
    return (
      <Denied title="IT removed this browser" facts={facts} recorded="The removal is in the activity log." action={<Button kind="primary" onClick={onAgain}>Ask for access again</Button>}>
        <p>Its key stays blocked, and nothing about any student is left on this screen. It can come back only as a new request, with a new key that IT approves.</p>
      </Denied>
    );
  const network = b.status === 'approved';
  return (
    <Denied title={network ? 'This is not an office network' : 'This browser isn’t registered with the office'} facts={facts} recorded="This attempt is in the activity log. IT and the manager have an alert about it.">
      <p>{network
        ? <>The browser is registered, but IT has not approved the connection <b>{access.network.address}</b>. Nothing about any student was loaded.</>
        : <>EduCRM opens only in browsers that IT has registered, on an office network. Nothing about any student was loaded, and a password would not help here.</>}</p>
      {!network && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-md bg-well px-5 py-4">
          <p className="text-3xl font-[600] tracking-[0.1em] [font-stretch:88%]" aria-label={`Number ${b.confirm.split('').join(' ')}`}>{number}</p>
          <p className="min-w-0 flex-1 basis-56 text-soft">Read this number to your IT approver. It ties the approval to this browser and no other.</p>
        </div>
      )}
      <Waiting>{network ? 'Waiting for IT to approve this connection.' : 'Waiting for IT to approve this browser.'} This page continues by itself.</Waiting>
      {demo && (
        <div className="space-y-3 border-t border-line pt-5">
          {it && network && seat === 'it' ? <Button kind="primary" busy={busy} onClick={() => void run(async () => onAccess(await setUpIt(api)))}>Approve this connection</Button>
            : it ? <Button kind="primary" onClick={toIt}>Open the IT approver’s page</Button> : null}
          <p className="text-sm text-soft">{it
            ? <>You play both parts in this test workspace. Rahul from IT sits at another computer, which was registered when you opened it.{!network && ' The button also copies the number, so you can paste it there.'}</>
            : 'Approve it in the browser where this test workspace was opened, as Rahul, the IT approver. This browser can’t do that for itself.'}</p>
          {error && <p className="text-sm text-stop" role="alert">{error.message}</p>}
        </div>
      )}
    </Denied>
  );
}

export function Frame({ wide, children }: { wide?: boolean; children: ReactNode }) {
  return (
    <div className="min-h-dvh px-5 py-7 sm:px-10">
      <header><a href="/" className="inline-flex items-center gap-2.5 text-lg font-[600]"><Mark /> EduCRM</a></header>
      <main className={cx('mx-auto mt-6 sm:mt-10', wide ? 'max-w-[760px]' : 'max-w-[620px]')}>{children}</main>
    </div>
  );
}
function Step({ n, icon, title, done, doneText, children }: { n: number; icon: ReactNode; title: string; done: boolean; doneText: string; children?: ReactNode }) {
  return (
    <li className={cx('rounded-lg border bg-white', done ? 'border-leaf-line bg-leaf-wash' : 'border-edge shadow-lift')} aria-current={done ? undefined : 'step'}>
      <div className="flex items-center gap-3 px-5 py-3.5">
        <span className="text-leaf" aria-hidden>{done ? <CheckCircle size={22} weight="fill" /> : icon}</span>
        <h2 className="flex-1 text-lg">{title}</h2>
        <span className="text-sm text-soft">{done ? doneText : `Step ${n} of 3`}</span>
      </div>
      {!done && <div className="animate-arrive px-5 pb-5">{children}</div>}
    </li>
  );
}
const Waiting = ({ children }: { children: ReactNode }) => <p className="flex items-center gap-2 text-due" role="status"><span className="size-2 animate-pulse-slow rounded-full bg-marigold" aria-hidden /> {children}</p>;

// ── Who are you ───────────────────────────────────────────────────────────────

function SignIn({ api, info, seat, as, onDone }: { api: StaffApi; info: Info; seat: Seat; as: string | null; onDone: (sid: string) => void }) {
  const [, go] = useLocation();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [staffId, setStaffId] = useState('');
  // IT can hand out an address that opens straight on the start code. The setup page adds the code itself.
  const [handed] = useState(() => new URLSearchParams(location.hash.slice(1)));
  const [starting, setStarting] = useState(() => handed.get('start'));
  // A code has no business in the address bar or the browser's history.
  useEffect(() => { if (location.hash) history.replaceState(history.state, '', location.pathname); }, []);
  const [typing, setTyping] = useState(false);
  const first = useDo();
  // A test workspace only: its password and one-time code are printed for everybody, so both steps can be done in one go.
  // The server checks them as always, and an office has neither the list of people nor the printed code.
  const auto = info.people?.find((p) => p.login === as && !p.own);
  // Whoever was stopped, or still waits for a yes, is not in the list.
  const shut = !!as && !!info.people && !info.people.some((p) => p.login === as);
  const quick = useDo();
  const { run: hurry } = quick;
  useEffect(() => {
    if (!auto) return;
    void hurry(async () => {
      const { ticket: made } = await api.tell<Ticket>('/open/signin', { login: auto.login, password: info.password });
      const { code } = await api.tell<{ code: string }>('/demo/code', { staffId: auto.id });
      onDone((await api.tell<{ sid: string }>('/open/signin/code', { ticket: made, code })).sid);
    });
    // Once, when this step opens.
  }, []);
  const begin = (who: string, secret: string) => first.run(async () => {
    const answer = await api.tell<Ticket>('/open/signin', { login: who, password: secret });
    setStaffId(who.trim().toLowerCase());
    setTicket(answer);
  });
  if (auto && !quick.error) return <p className="flex items-center gap-3" role="status"><Monogram name={auto.name} /><span><b className="block">Signing in as {auto.name}</b><span className="text-soft">With the password and the one-time code of this test workspace</span></span></p>;
  if (ticket) return <SecondStep api={api} ticket={ticket} staffId={staffId} demo={info.demo} onBack={() => { setTicket(null); setStarting(null); }} onDone={onDone} />;
  if (starting !== null) return <StartForm api={api} given={starting} code={handed.get('code') ?? ''} onBack={() => setStarting(null)} onTicket={(who, made) => { setStaffId(who); setTicket(made); }} />;

  // Two computers, two lists: IT's own one, and the one that everybody else sits at.
  const split = info.demo && !!openerOf(api.workspace);
  const people = (info.people ?? []).filter((p) => !split || seat === 'office' || p.role === 'it');
  const elsewhere = (role: Role) => split && seat === 'office' && role === 'it';
  const tour = TOUR.flatMap((id) => people.filter((p) => p.id === id));
  const printed = [...tour, ...people.filter((p) => !TOUR.includes(p.id))].filter((p) => !p.own);
  const form = (
    <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); void begin(login, password); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Login">{(id) => <input id={id} className="field" autoComplete="username" autoCapitalize="none" spellCheck={false} value={login} onChange={(e) => setLogin(e.target.value)} required />}</Field>
        <Field label="Password">{(id) => <input id={id} className="field" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><Button type="submit" kind="primary" busy={first.busy}>Continue</Button><button type="button" className="text-sm text-leaf underline" onClick={() => setStarting(login)}>First time here, or forgot the password?</button></div>
    </form>
  );
  return (
    <div className="space-y-4">
      {info.demo && (
        <>
          {shut && <Notice title="This account is closed at the moment">Choose Arjun, the manager, and give access back under People.</Notice>}
          <p className="text-soft">{split && seat === 'it' ? 'This is the IT approver’s own computer.' : 'Choose a made-up person.'}{tour.some((p) => p.id === 'priya') && ' Start with Priya to see the whole journey.'}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {tour.map((p) => (
              <button key={p.id} type="button" disabled={first.busy} onClick={() => { if (elsewhere(p.role)) return go(`/w/${api.workspace}?as=${p.login}`); setLogin(p.login); if (p.own) { setPassword(''); setTyping(true); return; } setPassword(info.password!); void begin(p.login, info.password!); }} className="flex items-center gap-3 rounded-md border border-edge bg-white px-3 py-2.5 text-left transition-colors hover:border-leaf hover:bg-leaf-wash disabled:opacity-60">
                <Monogram name={p.name} />
                <span className="min-w-0">
                  <span className="block font-[600]">{p.name}</span>
                  <span className="block text-sm text-soft">{ROLE_LABEL[p.role]}. {elsewhere(p.role) ? 'Sits at another computer' : p.own ? 'Has a password of their own' : DUTY[p.role]}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {info.demo ? (
        <details open={typing} onToggle={(e) => setTyping(e.currentTarget.open)} className="group space-y-3">
          <summary className="w-fit text-sm text-leaf">Sign in by typing, or as someone else</summary>
          {split && seat === 'it' && <button type="button" className="text-sm text-leaf underline" onClick={() => go(`/w/${api.workspace}`)}>Go to the computer of the counsellors</button>}
          <p className="text-sm text-soft">Password for everyone here: <b className="text-ink">{info.password}</b>. Names: {printed.map((p) => p.login).join(', ')}.</p>
          {form}
        </details>
      ) : form}
      {(first.error ?? quick.error) && <Notice tone="stop">{(first.error ?? quick.error)!.message}</Notice>}
    </div>
  );
}

/** The code comes from IT. The password is theirs alone. */
function StartForm({ api, given, code: handed, onBack, onTicket }: { api: StaffApi; given: string; code: string; onBack: () => void; onTicket: (login: string, ticket: Ticket) => void }) {
  const [login, setLogin] = useState(given);
  const [code, setCode] = useState(handed);
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const act = useDo();
  const problem = passwordProblem(password, { name: '', login });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const as = login.trim().toLowerCase();
    void act.run(async () => onTicket(as, await api.tell<Ticket>('/open/start', { login: as, code, password })));
  };
  return (
    <form onSubmit={submit} className="animate-arrive space-y-3">
      <p className="text-soft">Your IT approver gives you a start code. With it you choose a password that nobody else knows.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Login">{(id) => <input id={id} className="field" autoComplete="username" autoCapitalize="none" spellCheck={false} value={login} onChange={(e) => setLogin(e.target.value)} required />}</Field>
        <Field label="Start code">{(id) => <input id={id} className="field tracking-[0.12em] uppercase" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} required autoFocus={!!given && !handed} />}</Field>
      </div>
      <Field label="New password" hint={!password ? `${MIN_PASSWORD} characters or more. A short sentence is easy to remember.` : (problem ?? 'Good. Nobody can look it up for you, so remember it well.')}>
        {(id, by) => (
          <span className="relative block">
            <input id={id} aria-describedby={by} className="field pr-16" type={shown ? 'text' : 'password'} autoComplete="new-password" maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus={!!handed} />
            <button type="button" className="absolute inset-y-0 right-0 px-3 text-sm text-leaf" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
          </span>
        )}
      </Field>
      {act.error && <Notice tone="stop">{act.error.message}</Notice>}
      <div className="flex flex-wrap gap-2"><Button type="submit" kind="primary" busy={act.busy} disabled={!login.trim() || !code.trim() || !!problem}>Save and continue</Button><Button kind="quiet" onClick={onBack}>Back</Button></div>
    </form>
  );
}

function SecondStep({ api, ticket, staffId, demo, onBack, onDone }: { api: StaffApi; ticket: Ticket; staffId: string; demo: boolean; onBack: () => void; onDone: (sid: string) => void }) {
  const [way, setWay] = useState<'choose' | 'code'>('choose');
  const [code, setCode] = useState('');
  const [cancelled, setCancelled] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const act = useDo();
  const passkey = () => act.run(async () => {
    setCancelled(false);
    const { purpose, options } = await api.tell<{ purpose: 'use' | 'create'; options: any }>('/open/signin/options', { ticket: ticket.ticket });
    let response: unknown;
    try {
      response = purpose === 'create' ? await startRegistration({ optionsJSON: options }) : await startAuthentication({ optionsJSON: options });
    } catch {
      setCancelled(true);
      return;
    }
    onDone((await api.tell<{ sid: string }>('/open/signin/passkey', { ticket: ticket.ticket, response })).sid);
  });
  const useCode = () => act.run(async () => {
    setWay('code');
    if (demo) setCode((await api.tell<{ code: string }>('/demo/code', { staffId })).code);
    setTimeout(() => field.current?.focus(), 0);
  });
  const finish = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => onDone((await api.tell<{ sid: string }>('/open/signin/code', { ticket: ticket.ticket, code })).sid));
  };
  const expired = act.error?.code === 'signin_expired';
  return (
    <div className="animate-arrive space-y-4">
      <div className="flex items-center gap-3">
        <Monogram name={ticket.name} />
        <div className="flex-1">
          <div className="font-[600]">{ticket.name}</div>
          <div className="text-sm text-soft">Password accepted. One more step.</div>
        </div>
        <Button kind="quiet" size="sm" onClick={onBack}>Not {ticket.name.split(' ')[0]}?</Button>
      </div>
      {way === 'choose' ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" disabled={act.busy} onClick={() => void useCode()} className={cx('rounded-md border p-3.5 text-left transition-colors hover:border-leaf hover:bg-leaf-wash', demo ? 'border-leaf bg-leaf-wash' : 'order-2 border-edge bg-white')}>
            <span className="flex items-center gap-2 font-[600]"><Keyhole size={20} className="text-leaf" aria-hidden /> One-time code</span>
            <span className="mt-0.5 block text-sm text-soft">{demo ? 'Fastest for a review. The code is issued to you here.' : 'Ask your IT approver for six digits. They work once.'}</span>
          </button>
          <button type="button" disabled={act.busy} onClick={() => void passkey()} className="rounded-md border border-edge bg-white p-3.5 text-left transition-colors hover:border-leaf hover:bg-leaf-wash">
            <span className="flex items-center gap-2 font-[600]"><Fingerprint size={20} className="text-leaf" aria-hidden /> {ticket.hasPasskey ? 'Use my passkey' : 'Create a passkey'}</span>
            <span className="mt-0.5 block text-sm text-soft">Fingerprint, face or this computer's PIN. This is the everyday way.</span>
          </button>
        </div>
      ) : (
        <form onSubmit={finish} className="flex flex-wrap items-end gap-3">
          <Field label="One-time code" hint={demo ? 'Issued just now by the test workspace. It works once.' : 'From your IT approver. It works once.'}>
            {(id, by) => <input ref={field} id={id} aria-describedby={by} className="field text-lg tracking-[0.2em]" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))} required />}
          </Field>
          <Button type="submit" kind="primary" className="mb-6" busy={act.busy}>Sign in</Button>
          <Button kind="quiet" className="mb-6" onClick={() => setWay('choose')}>Back</Button>
        </form>
      )}
      {cancelled && <Notice>The passkey step was closed. Try it again, or use a one-time code.</Notice>}
      {act.error && <Notice tone="stop" action={expired ? <Button size="sm" onClick={onBack}>Start again</Button> : undefined}>{act.error.message}</Notice>}
    </div>
  );
}
