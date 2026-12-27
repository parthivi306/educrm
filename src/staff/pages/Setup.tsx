import { Browser, CheckCircle, WifiHigh } from '@phosphor-icons/react';
import { useEffect, useState, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import { ApiError, Bones, Button, Field, Notice, Tick, useDo } from '../../ui/kit.tsx';
import { askSetup, type SetupState } from '../lib/api.ts';
import { browserLabel, identityFor, publicKey } from '../lib/identity.ts';
import { Frame } from './Door.tsx';
import { suggestLogin } from './people.tsx';

/** The Worker marks its pages, so an office never shows the start page of a test site. */
export const inOffice = () => document.documentElement.dataset['mode'] === 'office';

/** What an office finds at its start address: its own door, or the one page that sets it up. */
export function OfficeStart({ again = false }: { again?: boolean }) {
  const [, go] = useLocation();
  const [state, setState] = useState<SetupState | null>(null);
  const [problem, setProblem] = useState<ApiError | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => { document.title = 'EduCRM'; }, []);
  useEffect(() => {
    let current = true;
    askSetup<SetupState>().then(
      (s) => { if (!current) return; if (s.ready && !again) go(`/w/${s.workspace}`, { replace: true }); else setState(s); },
      (e) => { if (current) setProblem(e instanceof ApiError ? e : new ApiError(0, 'fault', 'This page could not start. Please reload it.')); },
    );
    return () => { current = false; };
  }, [again, go, round]);
  if (problem) return <Frame><Notice tone="stop" title="This page could not start" action={<Button onClick={() => { setProblem(null); setRound(round + 1); }}>Try again</Button>}>{problem.message}</Notice></Frame>;
  return <Frame>{state ? <SetupForm state={state} /> : <Bones rows={5} className="p-0" />}</Frame>;
}

interface Done { workspace: string; login: string; code: string; hours: number; once: string }

function SetupForm({ state }: { state: SetupState }) {
  const [code, setCode] = useState('');
  const [office, setOffice] = useState('');
  const [name, setName] = useState('');
  const [typedLogin, setTypedLogin] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const { busy, error, run } = useDo();
  const login = typedLogin ?? suggestLogin(name, new Set());
  const range = state.network.family === 'IPv6';
  const ready = code.trim() && office.trim().length > 1 && name.trim().length > 1 && login.length > 1 && (!range || checked);
  const field = error ? String(error.extra['field'] ?? error.code) : null;
  const under = (key: string, code = key) => (field === key || field === code ? error!.message : null);
  const placed = field !== null && ['wrong_code', 'used', 'code', 'office', 'name', 'login'].includes(field);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    void run(async () => {
      const jwk = await publicKey(await identityFor(state.workspace));
      setDone(await askSetup<Done>({ code, office, name, login, label: browserLabel(), jwk, rangeChecked: checked }));
    });
  };
  if (done)
    return (
      <>
        <h1 className="flex items-center gap-2.5 text-xl"><CheckCircle size={26} weight="fill" className="text-leaf" aria-hidden /> {office} is ready</h1>
        <p className="mt-2 text-soft">Your login is <b className="text-ink">{done.login}</b>. Next you choose a password that nobody else knows, then a passkey. From then on you let in everyone else.</p>
        <div className="mt-5 rounded-lg border border-edge bg-white px-5 py-4">
          <p className="text-soft">Only if this computer can't make a passkey, use this one-time code instead. It works for 10 minutes.</p>
          <p className="mt-1 text-2xl font-[600] tracking-[0.14em]">{done.once.slice(0, 3)} {done.once.slice(3)}</p>
        </div>
        {/* The start code sits after "#", so it reaches no server log. The next page takes it out of the address. */}
        <Button kind="primary" size="lg" className="mt-5" onClick={() => location.assign(`/w/${done.workspace}#start=${encodeURIComponent(done.login)}&code=${done.code}`)}>Choose my password</Button>
      </>
    );
  return (
    <>
      <h1 className="text-xl">{state.ready ? 'Let a new IT approver in' : 'Set up this office'}</h1>
      <p className="mt-1 text-soft">{state.ready ? 'For the day nobody in IT can sign in any more. It needs a new setup code, and the manager is told.' : 'Do this once, on the first office computer. It makes you the IT approver, who lets in every other person, browser and network.'}</p>
      <form onSubmit={submit} className="mt-6 space-y-4">
        <Field label="Setup code" hint="From whoever put EduCRM online. It works once." error={under('wrong_code', 'used') ?? under('code')}>{(id, by) => <input id={id} aria-describedby={by} className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={200} value={code} onChange={(e) => setCode(e.target.value)} autoFocus />}</Field>
        <Field label="Name of this office" error={under('office')}>{(id) => <input id={id} className="field" maxLength={60} placeholder="Gurugram" value={office} onChange={(e) => setOffice(e.target.value)} />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Your full name" error={under('name')}>{(id) => <input id={id} className="field" autoComplete="name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Your login" error={under('login')}>{(id) => <input id={id} className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={30} value={login} onChange={(e) => setTypedLogin(e.target.value.toLowerCase())} />}</Field>
        </div>
        <div className="rounded-lg border border-line bg-white px-4 py-3">
          <p className="mb-2 font-[560]">This registers</p>
          <p className="flex items-center gap-2 text-soft"><Browser size={19} className="text-leaf" aria-hidden /> {browserLabel()}, the browser you are using now</p>
          <p className="mt-1 flex items-center gap-2 text-soft"><WifiHigh size={19} className="text-leaf" aria-hidden /> {state.network.address === 'this computer' ? 'This computer' : state.network.address}, the network you are on now</p>
          {range && <div className="mt-3"><Tick checked={checked} onChange={setChecked}>This connection belongs to the office alone, and the internet provider confirmed its range</Tick></div>}
        </div>
        {error && !placed && <Notice tone="stop">{error.message}</Notice>}
        <Button type="submit" kind="primary" size="lg" busy={busy} disabled={!ready}>{state.ready ? 'Let me in' : 'Set up this office'}</Button>
      </form>
    </>
  );
}
