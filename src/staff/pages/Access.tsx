import { Browser, DotsThree, Globe, Plus, UserPlus, WifiHigh } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { CHANNELS } from '../../shared/domain.ts';
import { ROLE_LABEL, can } from '../../shared/policy.ts';
import { dayAndTimeIn } from '../../shared/time.ts';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Dialog, Field, Menu, Monogram, Notice, Tag, Tick, useDo, useToast } from '../../ui/kit.tsx';
import { firstName, listed, plural } from '../../ui/words.ts';
import { ConnectFormDialog } from './forms.tsx';
import { requestRef } from '../Denied.tsx';
import { tellTheDoor } from '../lib/seat.ts';
import { useSession } from '../lib/session.tsx';
import type { AccessView, Colleague, Device, StartCode } from '../lib/types.ts';
import { WhyDialog } from './Security.tsx';
import { BrowserPeopleDialog, PersonDialog, StartCodeDialog } from './people.tsx';

/** What IT wants to know about somebody at a glance. */
const standing = (p: Colleague) =>
  p.status === 'waiting' ? 'waits for a yes' : p.status !== 'active' ? 'access stopped' : p.asked ? 'a new role waits for a yes' : !p.started ? (p.code === 'waiting' ? 'has not signed in yet' : 'start code ran out') : p.sessions ? `signed in on ${plural(p.sessions, 'tab')}` : null;

type Asking = { title: string; text: string; path: string; action: string } | null;

/** IT's question: which browsers, networks and people may open student records? A manager sees the same, and can remove a browser. */
export default function Access() {
  const { api, me } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const now = useOfficeNow();
  const { data, error, refetch } = useQuery({ queryKey: ['access'], queryFn: () => api.get<AccessView>('/access') });
  const [approving, setApproving] = useState<Device | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [adding, setAdding] = useState<{ cidr: string; officeId: string } | 'new' | null>(null);
  const [code, setCode] = useState<{ name: string; code: string } | null>(null);
  const [person, setPerson] = useState<Colleague | 'new' | null>(null);
  const [start, setStart] = useState<({ name: string; login: string; hasBrowser: boolean } & StartCode) | null>(null);
  const [sharing, setSharing] = useState<Device | null>(null);
  const [connecting, setConnecting] = useState(false);
  const act = useDo();
  if (error && !data) return <div className="p-8"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={7} className="p-8" />;
  const refresh = () => void queries.invalidateQueries({ queryKey: ['access'] });
  const approves = can(me.role, 'device.approve');
  const waiting = data.devices.filter((d) => d.status === 'pending');
  const known = data.devices.filter((d) => d.status !== 'pending');
  const office = (id: string | null) => data.offices.find((o) => o.id === id)?.name ?? '';
  const post = (path: string, body: unknown, said: string) => void act.run(() => api.post(path, body)).then((ok) => { refresh(); if (ok) toast(said); });
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto max-w-[1080px] space-y-9">
        <section>
          <h1 className="text-xl">{waiting.length ? `${plural(waiting.length, 'browser')} waiting for approval` : 'No browser is waiting'}</h1>
          <p className="text-soft">{approves ? 'Ask the person to read you the number on their screen. It ties your approval to that exact browser.' : 'IT approves browsers and networks. You can remove a browser at once, and everybody on it is signed out.'}</p>
          {act.error && <div className="mt-3"><Notice tone="stop">{act.error.message}</Notice></div>}
          {waiting.length > 0 && <ul className="mt-4 grid gap-3 md:grid-cols-2">{waiting.map((d) => (
            <li key={d.id} className="flex items-center gap-3 rounded-lg border border-due-line bg-due-tint px-4 py-3.5">
              <Browser size={26} className="text-due" aria-hidden />
              <div className="min-w-0 flex-1"><b>{d.label}</b>, <span className="text-soft">request {requestRef(d.id)}</span><div className="text-sm text-soft">Asked {dayAndTimeIn(d.createdAt, now)} from {d.network}</div></div>
              <Button size="sm" kind="quiet" onClick={() => setAsking({ title: `Refuse ${d.label}?`, text: 'The browser will be told that it was removed.', path: `/devices/${d.id}/revoke`, action: 'Refuse' })}>Refuse</Button>
              {approves && <Button size="sm" kind="primary" onClick={() => setApproving(d)}>Approve</Button>}
            </li>
          ))}</ul>}
        </section>

        <section aria-labelledby="browsers">
          <h2 id="browsers" className="text-lg">Registered browsers</h2>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {known.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <Browser size={22} className={d.status === 'approved' ? 'text-leaf' : 'text-faint'} aria-hidden />
                <div className="min-w-0 flex-1 basis-56"><b>{d.label}</b>{d.assetTag && <span className="text-soft">, tag {d.assetTag}</span>}<div className="truncate text-sm text-soft" title={d.people.map((p) => p.name).join(', ')}>{office(d.officeId)}{d.people.length ? `. Used by ${d.people.length > 3 ? plural(d.people.length, 'person', 'people') : listed(d.people.map((p) => firstName(p.name)))}` : ''}</div></div>
                <Tag tone={d.status === 'approved' ? 'good' : 'stop'}>{d.status === 'approved' ? 'Approved' : 'Removed'}</Tag>
                <span className="w-44 text-right text-sm text-soft max-md:hidden">{d.status === 'revoked' && d.revokedAt ? `Removed ${dayAndTimeIn(d.revokedAt, now)}` : d.approver ? `Approved by ${firstName(d.approver)}` : ''}</span>
                {d.status === 'approved' && approves && <Button size="sm" onClick={() => setSharing(d)}>Change people</Button>}
                {d.status === 'approved' && <Button size="sm" onClick={() => setAsking({ title: `Remove ${d.label}?`, text: 'Everyone using it is signed out at once and their screens are cleared. It can only return as a new request.', path: `/devices/${d.id}/revoke`, action: 'Remove browser' })}>Remove</Button>}
              </li>
            ))}
            {!known.length && <li className="py-6 text-center text-soft">No browser has been approved yet.</li>}
          </ul>
        </section>

        <section aria-labelledby="networks">
          <div className="flex items-end justify-between gap-3"><div><h2 id="networks" className="text-lg">Office networks</h2><p className="text-sm text-soft">Requests from anywhere else are refused, even from a registered browser.</p></div>{can(me.role, 'network.write') && <Button size="sm" icon={<Plus size={15} aria-hidden />} onClick={() => setAdding('new')}>Add a network</Button>}</div>
          {data.networks.filter((n) => n.status === 'asked').map((n) => (
            <div key={n.id} className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-due-line bg-due-tint px-4 py-3">
              <WifiHigh size={24} className="text-due" aria-hidden />
              <div className="min-w-0 flex-1 basis-60"><b>{n.cidr}</b><div className="text-sm text-soft">{n.label} was refused here {dayAndTimeIn(n.createdAt, now)}. Is this a line of the office?</div></div>
              {can(me.role, 'network.write') && <><Button size="sm" kind="quiet" onClick={() => post(`/networks/${n.id}/remove`, {}, 'Refused. It stays closed.')}>Refuse</Button><Button size="sm" kind="primary" onClick={() => setAdding(n)}>Approve this connection</Button></>}
            </div>
          ))}
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {data.networks.filter((n) => n.status === 'approved').map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3"><WifiHigh size={22} className="text-leaf" aria-hidden /><div className="min-w-0 flex-1"><b>{n.label}</b><div className="text-sm text-soft">{office(n.officeId)}, {n.cidr}</div></div>{can(me.role, 'network.write') && <Button size="sm" onClick={() => post(`/networks/${n.id}/remove`, {}, `${n.label} removed. Its next request will be refused.`)}>Remove</Button>}</li>
            ))}
            {!data.networks.some((n) => n.status === 'approved') && <li className="py-6 text-center text-soft">No network is approved, so nobody can open student records.</li>}
          </ul>
        </section>

        {can(me.role, 'person.access') && <section aria-labelledby="staff">
          {!me.demo && data.staff.filter((p) => p.role === 'it' && p.status === 'active').length === 1 && <div className="mb-5"><Notice tone="due" title="You are the only IT approver">Add a second one. Then a lost laptop or a forgotten password never locks IT out.</Notice></div>}
          <div className="flex items-end justify-between gap-3"><div><h2 id="staff" className="text-lg">People</h2><p className="text-sm text-soft">You prepare an account. A manager or the team lead says yes before it opens. You never see or choose anyone's password.</p></div><Button size="sm" icon={<UserPlus size={16} aria-hidden />} onClick={() => setPerson('new')}>Add a person</Button></div>
          <ul className="mt-3 grid gap-x-8 border-t border-line md:grid-cols-2">
            {data.staff.map((p) => (
              <li key={p.id} className="flex items-center gap-3 border-b border-line py-2.5">
                <Monogram name={p.name} off={p.status !== 'active'} />
                <div className="min-w-0 flex-1"><b>{p.name}</b><div className="text-sm text-soft">{[ROLE_LABEL[p.role], p.team, standing(p)].filter(Boolean).join(', ')}</div></div>
                {p.id === me.id ? <span className="text-sm text-soft">You</span> : (
                  <Menu label={`Access for ${p.name}`} className="inline-flex size-9 items-center justify-center rounded-md text-soft hover:bg-well" trigger={<DotsThree size={20} weight="bold" aria-hidden />}
                    items={[
                      { label: 'Change details', note: 'Role, team, languages, places', onPick: () => setPerson(p) },
                      { label: p.started ? 'Give a new start code' : 'Give another start code', note: p.started ? 'Forgot the password, or lost the passkey' : 'The earlier one stops working', disabled: p.status === 'off', onPick: () => void act.run(async () => setStart({ name: p.name, login: p.login, hasBrowser: data.devices.some((d) => d.status === 'approved' && d.people.some((x) => x.id === p.id)), ...(await api.post<StartCode>(`/people/${p.id}/start-code`)) })).then(refresh) },
                      { label: 'Issue a one-time code', note: 'Second step without a passkey. 10 minutes', disabled: p.status !== 'active' || !p.started, onPick: () => void act.run(async () => setCode({ name: p.name, code: (await api.post<{ code: string }>(`/people/${p.id}/signin-code`)).code })) },
                      { label: 'Sign out everywhere', disabled: !p.sessions, onPick: () => setAsking({ title: `Sign ${p.name} out everywhere?`, text: 'Their screens are cleared at once.', path: `/people/${p.id}/end-sessions`, action: 'Sign out' }) },
                      null,
                      p.status !== 'off' ? { label: 'Stop access', note: 'At once, on every screen', danger: true, onPick: () => setAsking({ title: `Stop access for ${p.name}?`, text: 'Every open screen is cleared at once, and signing in is refused.', path: `/people/${p.id}/stop`, action: 'Stop access' }) } : { label: 'Ask to give access back', note: 'A manager or the team lead decides', onPick: () => post(`/people/${p.id}/ask`, {}, `Asked. ${p.name} can sign in once somebody says yes.`) },
                    ]} />
                )}
              </li>
            ))}
          </ul>
        </section>}

        {can(me.role, 'form.write') && <section aria-labelledby="forms">
          <div className="flex items-end justify-between gap-3"><div><h2 id="forms" className="text-lg">Website forms</h2><p className="text-sm text-soft">Enquiries from your own website join the queue by themselves. A form can add one and read nothing.</p></div><Button size="sm" icon={<Plus size={15} aria-hidden />} onClick={() => setConnecting(true)}>Connect a form</Button></div>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {data.forms.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <Globe size={22} className={f.closedAt ? 'text-faint' : 'text-leaf'} aria-hidden />
                <div className="min-w-0 flex-1 basis-56"><b>{f.label}</b><div className="text-sm text-soft">{f.received ? `${plural(f.received, 'enquiry', 'enquiries')}, the last ${dayAndTimeIn(f.lastAt!, now)}` : 'Nothing has arrived yet'}. Allows {listed(f.channels.map((c) => CHANNELS[c]))}.</div></div>
                <Tag tone={f.closedAt ? 'stop' : 'good'}>{f.closedAt ? 'Off' : 'On'}</Tag>
                {!f.closedAt && <Button size="sm" onClick={() => post(`/forms/${f.id}/close`, {}, `${f.label} is switched off`)}>Switch off</Button>}
              </li>
            ))}
            {!data.forms.length && <li className="py-6 text-center text-soft">No form is connected yet.</li>}
          </ul>
        </section>}
      </div>
      {connecting && <ConnectFormDialog onClose={() => setConnecting(false)} onConnected={refresh} />}
      {approving && <ApproveDialog device={approving} view={data} onClose={() => setApproving(null)} onDone={() => { refresh(); tellTheDoor(); toast(me.demo ? 'Registered. Go back to the other tab: it opens by itself.' : `${approving.label} is registered`); setApproving(null); }} />}
      {asking && <WhyDialog {...asking} field="why" danger onClose={() => setAsking(null)} />}
      {person && <PersonDialog view={data} person={person === 'new' ? null : person} onClose={() => setPerson(null)} onAdded={(who) => { refresh(); setPerson(null); setStart(who); }} onChanged={(waiting) => { refresh(); setPerson(null); toast(waiting ? 'Asked. Nothing changes until somebody says yes.' : 'Saved'); }} />}
      {start && <StartCodeDialog who={start} waiting={data.staff.find((p) => p.login === start.login)?.status === 'waiting'} onClose={() => setStart(null)} />}
      {sharing && <BrowserPeopleDialog view={data} device={sharing} onClose={() => setSharing(null)} onDone={() => { refresh(); setSharing(null); toast('Saved'); }} />}
      {adding && <NetworkDialog view={data} asked={adding === 'new' ? null : adding} onClose={() => setAdding(null)} onDone={() => { refresh(); setAdding(null); tellTheDoor(); toast('Network approved'); }} />}
      {code && <Dialog title={`One-time code for ${code.name}`} onClose={() => setCode(null)}><p className="text-center text-3xl font-[600] tracking-[0.16em]">{code.code.slice(0, 3)} {code.code.slice(3)}</p><p className="text-soft">Say it in person or on an internal line. It works once, within 10 minutes, and only with {firstName(code.name)}'s password on a registered browser.</p></Dialog>}
    </div>
  );
}

function ApproveDialog({ device, view, onClose, onDone }: { device: Device; view: AccessView; onClose: () => void; onDone: () => void }) {
  const { api, me } = useSession();
  const [confirm, setConfirm] = useState('');
  const [tag, setTag] = useState(me.demo ? `GGN-0${13 + view.devices.filter((d) => d.status !== 'pending').length}` : '');
  const [office, setOffice] = useState(view.offices[0]?.id ?? '');
  const others = view.staff.filter((p) => p.status !== 'off' && p.id !== me.id);
  // The first computer of a test workspace is the one everybody is played on. The number still has to be typed.
  const [shared] = useState(() => me.demo && !view.devices.some((d) => d.status === 'approved' && d.people.some((p) => p.id !== me.id)));
  const [people, setPeople] = useState<string[]>(shared ? others.map((p) => p.id) : []);
  const { busy, error, run } = useDo();
  const submit = (e: FormEvent) => { e.preventDefault(); void run(() => api.post(`/devices/${device.id}/approve`, { confirm, assetTag: tag, officeId: office, people })).then((ok) => ok && onDone()); };
  return (
    <Dialog title={`Approve ${device.label}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={confirm.replace(/\s/g, '').length !== 6 || !tag.trim() || !people.length} onClick={(e) => submit(e as unknown as FormEvent)}>Approve browser</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Number on their screen" hint="Six digits. A wrong number is refused.">{(id, by) => <input id={id} aria-describedby={by} className="field max-w-44 text-lg tracking-[0.2em]" inputMode="numeric" maxLength={7} value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/[^\d ]/g, ''))} autoFocus />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Asset tag">{(id) => <input id={id} className="field" placeholder="GGN-014" maxLength={30} value={tag} onChange={(e) => setTag(e.target.value)} />}</Field>
          <Field label="Office">{(id) => <select id={id} className="field" value={office} onChange={(e) => setOffice(e.target.value)}>{view.offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}</Field>
        </div>
        <fieldset><legend className="mb-2 font-[560]">Who may use it?{shared && <span className="font-normal text-soft"> You play everybody on this one, so all are ticked.</span>}</legend><div className="grid gap-2 sm:grid-cols-2">{others.map((p) => <Tick key={p.id} checked={people.includes(p.id)} onChange={(on) => setPeople(on ? [...people, p.id] : people.filter((x) => x !== p.id))}>{p.name}</Tick>)}</div></fieldset>
      </form>
    </Dialog>
  );
}

function NetworkDialog({ view, asked, onClose, onDone }: { view: AccessView; asked: { cidr: string; officeId: string } | null; onClose: () => void; onDone: () => void }) {
  const { api } = useSession();
  const [label, setLabel] = useState('');
  const [cidr, setCidr] = useState(asked?.cidr ?? '');
  const [office, setOffice] = useState(asked?.officeId ?? view.offices[0]?.id ?? '');
  const [checked, setChecked] = useState(false);
  const { busy, error, run } = useDo();
  const range = /\/(?!32\s*$)\d+/.test(cidr) || cidr.includes(':');
  return (
    <Dialog title="Add an office network" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!label.trim() || !cidr.trim() || (range && !checked)} onClick={() => void run(() => api.post('/networks', { officeId: office, label, cidr, checked })).then((ok) => ok && onDone())}>Approve network</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name">{(id) => <input id={id} className="field" placeholder="Gurugram, second line" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />}</Field>
        <Field label="Office">{(id) => <select id={id} className="field" value={office} onChange={(e) => setOffice(e.target.value)}>{view.offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>}</Field>
      </div>
      <Field label="Public address or range" hint="For example 203.0.113.10. If the line has an IPv4 and an IPv6 address, add both.">{(id, by) => <input id={id} aria-describedby={by} className="field" spellCheck={false} value={cidr} onChange={(e) => setCidr(e.target.value)} />}</Field>
      {range && <Tick checked={checked} onChange={setChecked}>The internet provider confirmed that this whole range belongs to this office</Tick>}
      <Notice>Many broadband and mobile lines share one public address between customers. A fixed address from the provider is what makes this check strong.</Notice>
    </Dialog>
  );
}
