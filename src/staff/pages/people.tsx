import { Copy, SignIn, UserCheck } from '@phosphor-icons/react';
import { useState, type FormEvent } from 'react';
import { LANGUAGES, type Language } from '../../shared/domain.ts';
import { ROLES, ROLE_LABEL, type Role } from '../../shared/policy.ts';
import { Button, Choice, Dialog, Field, Notice, Tick, useDo, useToast } from '../../ui/kit.tsx';
import { firstName } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { AccessView, Colleague, Device, StartCode } from '../lib/types.ts';
import { openAs } from '../lib/windows.ts';

/** What somebody can open once the account is approved. */
export const SEES: Record<Role, string> = {
  counsellor: 'Their own students',
  lead: 'The students of one team',
  manager: 'Figures and the log, no names',
  it: 'Browsers and accounts, no students',
};

/** "Kavya Menon" becomes kavya, or kavya.m when there already is a kavya. */
export function suggestLogin(name: string, taken: Set<string>): string {
  const [first = '', ...rest] = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9\s]/g, '').trim().split(/\s+/);
  const initial = rest.at(-1)?.[0];
  const ideas = [first, ...(initial ? [`${first}.${initial}`] : []), ...[2, 3, 4, 5].map((n) => first + n)];
  return first ? (ideas.find((idea) => !taken.has(idea)) ?? '') : '';
}

/** One form for a new person and for somebody whose job changed. */
export function PersonDialog({ view, person, onClose, onAdded, onChanged }: { view: AccessView; person: Colleague | null; onClose: () => void; onAdded: (who: { name: string; login: string; hasBrowser: boolean } & StartCode) => void; onChanged: (waiting: boolean) => void }) {
  const { api, me } = useSession();
  const [name, setName] = useState(person?.name ?? '');
  const [typedLogin, setTypedLogin] = useState<string | null>(null);
  const [role, setRole] = useState<Role>(person?.role ?? 'counsellor');
  const [team, setTeam] = useState(person?.teamId ?? view.teams[0]?.id ?? '');
  const [languages, setLanguages] = useState<Language[]>(person?.teamId ? person.languages : ['hi', 'en']);
  const [places, setPlaces] = useState(String(person?.capacity || 10));
  const browsers = view.devices.filter((d) => d.status === 'approved');
  // A reviewer tries the new account at the computer the counsellors share, never at IT's own. In an office IT chooses.
  const [devices, setDevices] = useState<string[]>(me.demo ? browsers.filter((d) => d.id !== api.identity.device).map((d) => d.id) : []);
  const { busy, error, run } = useDo();
  const login = typedLogin ?? suggestLogin(name, new Set(view.staff.map((p) => p.login)));
  const helps = role === 'counsellor' || role === 'lead';
  const flip = <T,>(list: T[], item: T, on: boolean) => (on ? [...list, item] : list.filter((x) => x !== item));
  const ready = name.trim().length > 1 && login.length > 1 && (!helps || (team && languages.length > 0)) && (role !== 'counsellor' || Number(places) > 0);
  const details = { name, role, teamId: helps ? team : null, languages, capacity: role === 'counsellor' ? Number(places) : 10 };
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    void run(async () => {
      if (person) {
        return onChanged((await api.post<{ waiting: boolean }>(`/people/${person.id}/details`, details)).waiting);
      }
      onAdded({ name: name.trim(), login, hasBrowser: devices.length > 0, ...(await api.post<StartCode>('/people', { ...details, login, devices })) });
    });
  };
  return (
    <Dialog title={person ? `Change ${person.name}` : 'Add a person'} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!ready} onClick={() => save()}>{person ? 'Save' : 'Add and get a start code'}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name">{(id) => <input id={id} className="field" maxLength={60} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
          <Field label="Login">{(id) => person ? <input id={id} className="field" value={person.login} disabled /> : <input id={id} className="field" maxLength={30} autoComplete="off" autoCapitalize="none" spellCheck={false} value={login} onChange={(e) => setTypedLogin(e.target.value.toLowerCase())} />}</Field>
        </div>
        <Choice label="Role, and what it can see" columns={2} value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r], note: SEES[r] }))} />
        {helps && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Team">{(id) => <select id={id} className="field" value={team} onChange={(e) => setTeam(e.target.value)}>{view.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}</Field>
            {role === 'counsellor' && <Field label="Students at a time">{(id) => <input id={id} className="field" type="number" inputMode="numeric" min={1} max={200} value={places} onChange={(e) => setPlaces(e.target.value)} />}</Field>}
          </div>
        )}
        {helps && <fieldset><legend className="mb-2 font-[560]">Speaks</legend><div className="flex flex-wrap gap-x-6 gap-y-2">{(Object.keys(LANGUAGES) as Language[]).map((l) => <Tick key={l} checked={languages.includes(l)} onChange={(on) => setLanguages(flip(languages, l, on))}>{LANGUAGES[l]}</Tick>)}</div></fieldset>}
        {!person && (
          <fieldset>
            <legend className="mb-2 font-[560]">Which approved browsers may they use?</legend>
            <div className="grid gap-2">{browsers.map((d) => <Tick key={d.id} checked={devices.includes(d.id)} onChange={(on) => setDevices(flip(devices, d.id, on))}>{d.label}{d.assetTag && <span className="text-soft">, tag {d.assetTag}</span>}{d.id === api.identity.device && <span className="text-soft">, this one</span>}</Tick>)}</div>
            <p className="mt-2 text-sm text-soft">For a new computer leave these empty. Approve it when they open this address on it.</p>
          </fieldset>
        )}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}

/** `waiting` changes while this is open, the moment somebody says yes. */
export function StartCodeDialog({ who, waiting, onClose }: { who: { name: string; login: string; hasBrowser: boolean } & StartCode; waiting: boolean; onClose: () => void }) {
  const { api, me } = useSession();
  const toast = useToast();
  const first = firstName(who.name);
  return (
    <Dialog title={`Start code for ${who.name}`} onClose={onClose} footer={
      <>
        <Button icon={<Copy size={17} aria-hidden />} onClick={() => void navigator.clipboard.writeText(who.code).then(() => toast('Code copied'), () => toast('Copying was not allowed. Please type the code.', 'stop'))}>Copy the code</Button>
        {me.demo && waiting ? <Button kind="primary" icon={<UserCheck size={17} aria-hidden />} onClick={() => { if (!openAs(api.workspace, 'arjun')) toast('Your browser blocked the window. Allow pop-ups for this address.', 'stop'); }}>Approve it as the manager</Button> : me.demo && who.hasBrowser ? <Button kind="primary" icon={<SignIn size={17} aria-hidden />} onClick={() => void window.open(`/w/${api.workspace}#start=${encodeURIComponent(who.login)}`, '_blank', 'noopener')}>Try it as {first}</Button> : <Button kind="primary" onClick={onClose}>Done</Button>}
      </>
    }>
      <p className="text-center text-3xl font-[600] tracking-[0.1em]">{who.code}</p>
      <p className="text-center">Login: <b>{who.login}</b></p>
      <p className="text-soft">Give both to {first} in person. The code works once, within {who.hours} hours. With it {first} chooses a password that nobody else knows, not even you. It is not shown again.</p>
      {waiting && <Notice tone="due" title="Waiting for a yes">You prepared the account, and somebody else opens it: a manager, or for a counsellor the team lead. Until then the code is refused.</Notice>}
      {!who.hasBrowser && <Notice>{first} has no approved browser yet. Open this address on their computer, then approve it here and tick {first}.</Notice>}
    </Dialog>
  );
}

/** A shared desk, or a change of seats. */
export function BrowserPeopleDialog({ view, device, onClose, onDone }: { view: AccessView; device: Device; onClose: () => void; onDone: () => void }) {
  const { api } = useSession();
  const [people, setPeople] = useState(device.people.map((p) => p.id));
  const { busy, error, run } = useDo();
  const leaving = device.people.filter((p) => !people.includes(p.id));
  return (
    <Dialog title={`Who may use ${device.assetTag ?? device.label}?`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!people.length} onClick={() => void run(() => api.post(`/devices/${device.id}/people`, { people })).then((ok) => ok && onDone())}>Save</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <fieldset><legend className="sr-only">People</legend><div className="grid gap-2 sm:grid-cols-2">{view.staff.filter((p) => p.status !== 'off' || people.includes(p.id)).map((p) => <Tick key={p.id} checked={people.includes(p.id)} onChange={(on) => setPeople(on ? [...people, p.id] : people.filter((x) => x !== p.id))}>{p.name}</Tick>)}</div></fieldset>
      {leaving.length > 0 && <Notice tone="due">{leaving.length === 1 ? `${leaving[0]!.name} is` : `${leaving.length} people are`} signed out of this browser at once.</Notice>}
    </Dialog>
  );
}
