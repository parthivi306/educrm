import { Browser, CheckCircle, Fingerprint, IdentificationBadge, Keyhole, WifiHigh } from '@phosphor-icons/react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { MIN_PASSWORD, passwordProblem } from '../../shared/password.ts';
import { ROLE_LABEL, type Role } from '../../shared/policy.ts';
import { setOfficeTime } from '../../ui/clock.ts';
import { ApiError, Bones, Button, Field, Monogram, Notice, cx, useDo } from '../../ui/kit.tsx';
import { Mark } from '../../ui/Mark.tsx';
import { StaffApi } from '../lib/api.ts';
import { browserLabel, forgetIdentity, identityFor, publicKey, rememberDevice } from '../lib/identity.ts';

interface Info {
  demo: boolean;
  now: number;
  password?: string;
  /** `own`: chose a password of their own, so the printed one does not work for them. */
  people?: Array<{ id: string; name: string; login: string; role: Role; team: string | null; own: boolean }>;
}
interface Access {
  browser: { id: string; status: 'pending' | 'approved' | 'revoked'; confirm: string; label: string } | null;
  network: { address: string; approved: boolean };
}
interface Ticket { ticket: string; name: string; role: Role; hasPasskey: boolean }

const TOUR = ['priya', 'neha', 'arjun', 'rahul'];
const DUTY: Record<Role, string> = { counsellor: 'Helps students', lead: 'Runs the team, approves counsellors', manager: 'Approves people, sees figures and the log', it: 'Approves browsers, prepares accounts' };

export function Door({ workspace }: { workspace: string }) {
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
        const identity = await identityFor(workspace);
        const client = new StaffApi(workspace, identity);
        // The provider switched to another address in the middle of signing in, so step 2 opens again.
        client.onLost = () => void client.open<Access>('/open/browser').then((seen) => { if (current) setAccess(seen); }).catch(() => undefined);
        const about = await client.open<Info>('/open/info');
        let state = identity.device ? await client.open<Access>('/open/browser') : null;
        if (!state?.browser) {
          state = await client.tell<Access>('/open/browser', { jwk: await publicKey(identity), label: browserLabel() });
          await rememberDevice(workspace, identity, state.browser!.id);
          client.identity = { ...identity, device: state.browser!.id };
        }
        if (!current) return;
        setOfficeTime(about.now);
        localStorage.setItem('last-workspace', workspace);
        setApi(client);
        setInfo(about);
        setAccess(state);
        setProblem(null);
      } catch (e) {
        if (current) setProblem(e instanceof ApiError ? e : new ApiError(0, 'fault', 'This page could not start. Please reload it.'));
      }
    })();
    return () => { current = false; };
  }, [workspace, round]);

  const check = useCallback(async () => {
    if (api) setAccess(await api.open<Access>('/open/browser'));
  }, [api]);
  const ready = access?.browser?.status === 'approved' && access.network.approved;
  // Somebody in IT may be approving this browser from another desk, so this page looks again while it is in view.
  useEffect(() => {
    if (!api || ready) return;
    const timer = setInterval(() => { if (!document.hidden) void check().catch(() => undefined); }, 4_000);
    return () => clearInterval(timer);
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

  const browser = access.browser!;
  if (browser.status === 'revoked')
    return (
      <Frame>
        <Notice tone="stop" title="IT removed this browser" action={<Button kind="primary" onClick={() => void forgetIdentity(workspace).then(() => setRound(round + 1))}>Ask for access again</Button>}>
          It can come back only as a new request, with a new key that IT approves.
        </Notice>
      </Frame>
    );

  return (
    <Frame>
      <h1 className="text-xl">Three checks before any student record opens</h1>
      <p className="mt-1 text-soft">A password alone opens nothing. All three are checked again on every request.</p>
      <ol className="mt-6 space-y-3">
        <Step n={1} icon={<Browser size={22} />} title="This browser" done={browser.status === 'approved'} doneText={`${browser.label}, registered to the office`}>
          <p className="text-soft">
            {browser.label} has made its own signing key, which can't be copied to another computer from this page. IT approves it once, after matching this number:
          </p>
          <p className="my-3 font-[600] tracking-[0.14em] text-2xl [font-stretch:88%]" aria-label={`Number ${browser.confirm.split('').join(' ')}`}>{browser.confirm.slice(0, 3)} {browser.confirm.slice(3)}</p>
          {info.demo ? <Approve api={api} what="browser" onDone={setAccess}>Approve as the IT approver</Approve> : <Waiting>Read the number to your IT approver. This page continues by itself.</Waiting>}
        </Step>
        <Step n={2} icon={<WifiHigh size={22} />} title="This network" done={ready} locked={browser.status !== 'approved'} doneText={`${access.network.address === 'this computer' ? 'This computer' : access.network.address}, approved as an office network`}>
          <p className="text-soft">You are connecting from <b className="text-ink">{access.network.address}</b>. Student data opens only from networks IT has approved for the office.</p>
          <div className="mt-3">
            {info.demo ? <Approve api={api} what="network" onDone={setAccess}>Approve this connection</Approve> : <Waiting>Ask IT to approve this office connection.</Waiting>}
          </div>
        </Step>
        <Step n={3} icon={<IdentificationBadge size={22} />} title="You" done={false} locked={!ready} doneText="">
          {/* Replaced and not added, so that Back doesn't sign the same person in again. */}
          <SignIn api={api} info={info} onDone={(sid) => go(`/w/${workspace}/${sid}`, { replace: !!location.search })} />
        </Step>
      </ol>
    </Frame>
  );
}

export function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh px-5 py-7 sm:px-10">
      <header><a href="/" className="inline-flex items-center gap-2.5 text-lg font-[600]"><Mark /> EduCRM</a></header>
      <main className="mx-auto mt-6 max-w-[620px] sm:mt-10">{children}</main>
    </div>
  );
}
function Step({ n, icon, title, done, doneText, locked, children }: { n: number; icon: ReactNode; title: string; done: boolean; doneText: string; locked?: boolean; children: ReactNode }) {
  return (
    <li className={cx('rounded-lg border bg-white transition-colors', done ? 'border-leaf-line bg-leaf-wash' : locked ? 'border-line bg-paper' : 'border-edge shadow-lift')} aria-current={!done && !locked ? 'step' : undefined}>
      <div className={cx('flex items-center gap-3 px-5 py-3.5', locked && 'text-faint')}>
        <span className={cx(done ? 'text-leaf' : locked ? 'text-faint' : 'text-leaf')} aria-hidden>{done ? <CheckCircle size={22} weight="fill" /> : icon}</span>
        <h2 className="flex-1 text-lg">{title}</h2>
        {done ? <span className="text-sm text-soft">{doneText}</span> : <span className="text-sm text-soft">{locked ? `After step ${n - 1}` : `Step ${n} of 3`}</span>}
      </div>
      {!done && !locked && <div className="animate-arrive px-5 pb-5">{children}</div>}
    </li>
  );
}
function Approve({ api, what, onDone, children }: { api: StaffApi; what: 'browser' | 'network'; onDone: (a: Access) => void; children: ReactNode }) {
  const { busy, error, run } = useDo();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button kind="primary" busy={busy} onClick={() => void run(async () => onDone(await api.tell<Access>('/demo/approve', { what })))}>{children}</Button>
        <span className="text-sm text-soft">Test workspaces only. In the office, a person in IT does this.</span>
      </div>
      {error && <p className="text-sm text-stop" role="alert">{error.message}</p>}
    </div>
  );
}
const Waiting = ({ children }: { children: ReactNode }) => <p className="flex items-center gap-2 text-due" role="status"><span className="size-2 animate-pulse-slow rounded-full bg-marigold" aria-hidden /> {children}</p>;

// ── Who are you ───────────────────────────────────────────────────────────────

function SignIn({ api, info, onDone }: { api: StaffApi; info: Info; onDone: (sid: string) => void }) {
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
  const [as] = useState(() => new URLSearchParams(location.search).get('as'));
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
  const begin = (as: string, secret: string) => first.run(async () => {
    const answer = await api.tell<Ticket>('/open/signin', { login: as, password: secret });
    setStaffId(as.trim().toLowerCase());
    setTicket(answer);
  });
  if (auto && !quick.error) return <p className="flex items-center gap-3" role="status"><Monogram name={auto.name} /><span><b className="block">Signing in as {auto.name}</b><span className="text-soft">With the password and the one-time code of this test workspace</span></span></p>;
  if (ticket) return <SecondStep api={api} ticket={ticket} staffId={staffId} demo={info.demo} onBack={() => { setTicket(null); setStarting(null); }} onDone={onDone} />;
  if (starting !== null) return <StartForm api={api} given={starting} code={handed.get('code') ?? ''} onBack={() => setStarting(null)} onTicket={(as, made) => { setStaffId(as); setTicket(made); }} />;

  const people = info.people ?? [];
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
          <p className="text-soft">Choose a made-up person.{tour.some((p) => p.id === 'priya') && ' Start with Priya to see the whole journey.'}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {tour.map((p) => (
              <button key={p.id} type="button" disabled={first.busy} onClick={() => { setLogin(p.login); if (p.own) { setPassword(''); setTyping(true); return; } setPassword(info.password!); void begin(p.login, info.password!); }} className="flex items-center gap-3 rounded-md border border-edge bg-white px-3 py-2.5 text-left transition-colors hover:border-leaf hover:bg-leaf-wash disabled:opacity-60">
                <Monogram name={p.name} />
                <span className="min-w-0">
                  <span className="block font-[600]">{p.name}</span>
                  <span className="block text-sm text-soft">{ROLE_LABEL[p.role]}. {p.own ? 'Has a password of their own' : DUTY[p.role]}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {info.demo ? (
        <details open={typing} onToggle={(e) => setTyping(e.currentTarget.open)} className="group space-y-3">
          <summary className="w-fit text-sm text-leaf">Sign in by typing, or as someone else</summary>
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
