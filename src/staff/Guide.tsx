import { ArrowSquareOut, CheckCircle, Clock, DeviceMobile, FlagCheckered, Lightning, ShieldCheck, UserPlus, WarningOctagon, WhatsappLogo, X } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { CHANNELS, type Channel } from '../shared/domain.ts';
import type { Role } from '../shared/policy.ts';
import { DAY, HOUR, MINUTE, dayAndTime, istAt } from '../shared/time.ts';
import { TransportTag } from '../ui/channels.tsx';
import { serverNow, useOfficeNow } from '../ui/clock.ts';
import { Button, IconButton, cx, useDo, useToast } from '../ui/kit.tsx';
import { Qr } from '../ui/Qr.tsx';
import { firstName } from '../ui/words.ts';
import { sign } from './lib/identity.ts';
import type { Outcome, StaffApi } from './lib/api.ts';
import { useSession } from './lib/session.tsx';
import type { StudentRecord } from './lib/types.ts';
import { openStudentPage } from './lib/windows.ts';

interface Tools { now: number; clockOffset: number; nextSend: Mood; /** Aarav, until he deletes his details. */ hero: string | null; mine: string | null; outside: string | null }
type Mood = 'deliver' | 'refuse' | 'timeout' | 'repeat';

/** For whoever is judging: what to try, and the controls that make rare things happen now. */
export default function Guide({ onClose }: { onClose: () => void }) {
  const { api, me } = useSession();
  const { data: tools } = useQuery({ queryKey: ['tools'], queryFn: () => api.open<Tools>('/demo/tools'), staleTime: 2_000 });
  return (
    <aside aria-label="Guide for reviewers" className="scroll fixed top-8 right-0 bottom-0 z-20 w-[min(372px,100vw)] animate-arrive border-l border-line bg-paper shadow-panel max-lg:bottom-[62px]">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-paper py-2.5 pr-2.5 pl-5"><h2 className="text-lg">Guide for reviewers</h2><IconButton label="Close the guide" onClick={onClose}><X size={18} /></IconButton></header>
      <Part icon={<FlagCheckered size={19} />} title="Worth trying" open><Steps role={me.role} hero={tools?.hero} /></Part>
      <Part icon={<DeviceMobile size={19} />} title="Be the student" open={me.role === 'counsellor'}><StudentSide gone={tools?.hero === null} /></Part>
      <Part icon={<UserPlus size={19} />} title="Bring in somebody new" open={me.role === 'counsellor'}><Newcomers /></Part>
      <Part icon={<Clock size={19} />} title="Move the office clock"><OfficeClock tools={tools} /></Part>
      <Part icon={<ShieldCheck size={19} />} title="Try to break in">{tools && <Attacks tools={tools} />}</Part>
      <Part icon={<Lightning size={19} />} title="Make a message provider fail">{tools && <Provider mood={tools.nextSend} />}</Part>
      <Part icon={<WarningOctagon size={19} />} title="What is real here">
        <ul className="space-y-2">{[...(Object.keys(CHANNELS) as Channel[]).map((c) => ({ name: CHANNELS[c] as string, ...me.channels[c] })), { name: 'Phone line', ...me.phone }].map((c) => <li key={c.name} className="flex flex-wrap items-center gap-x-2"><b className="w-20">{c.name}</b><TransportTag transport={c.transport} /><span className="basis-full text-sm text-soft">{c.note}</span></li>)}</ul>
        <p className="mt-3 text-sm text-soft">People, universities and fees are made up. Access checks, permissions, the activity log, allocation and scheduling are the real thing.</p>
      </Part>
    </aside>
  );
}

function Part({ icon, title, open, children }: { icon: ReactNode; title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-b border-line">
      <summary className="flex min-h-12 list-none items-center gap-2.5 px-5 font-[600] hover:bg-well [&::-webkit-details-marker]:hidden"><span className="text-leaf" aria-hidden>{icon}</span><span className="flex-1">{title}</span><span className="text-soft transition-transform group-open:rotate-90" aria-hidden>›</span></summary>
      <div className="px-5 pb-5">{children}</div>
    </details>
  );
}

const STEPS: Record<Role, Array<{ text: string; to?: string; go?: string }>> = {
  counsellor: [
    { text: 'Open Aarav. All seven channels sit on one line, and “Aarav at a glance” tells you who he is in ten seconds. Click an underlined fact to see where it comes from.', to: '/today/HERO', go: 'Open Aarav' },
    { text: 'He asked for a call “kal shaam 5 baje”. Press Add 5:00 pm and it becomes the next step. If another step is planned, you are asked before it is replaced.' },
    { text: 'Press Call, then Voice call or Video call. You are also the student: Aarav’s page opens in a second window and rings there. Both microphones are real. A phone call is simulated, so there you press Pick up. Afterwards, record what you agreed.' },
    { text: 'Press Compare and add, tick two programmes and send them. On Aarav’s page, tap “I want this one”. It joins his applications at once.' },
    { text: 'Schedule a WhatsApp message for later. As Aarav, stop WhatsApp under My choices. Move the clock on: the message is blocked and the number is never read.' },
    { text: 'Bring in somebody new, below. The bar at the top says why you were chosen and who else was considered. After five minutes without Accept, the student moves on.' },
    { text: 'Send the enquiry form twice with one phone number and two names. You decide: same person, or a family sharing a phone.' },
    { text: 'On the page of somebody new, open My choices and press Delete my details. The record closes here at once, and the log keeps only that it happened.' },
  ],
  lead: [
    { text: 'Isha is new. Under People, say yes, or stop somebody’s access: their screen clears at once.', to: '/people', go: 'People' },
    { text: 'Under Enquiries, see where each new student came from, who was asked first and why.', to: '/enquiries', go: 'Enquiries' },
    { text: 'Under Pipeline, the whole team stands in five columns, from enquiry to enrolment.', to: '/students', go: 'Pipeline' },
    { text: 'Tenzin has nobody. Give Tenzin to someone who speaks Hindi.', to: '/team', go: 'Team' },
    { text: 'Mark Kabir as away. Choose who covers, and his students stay looked after.' },
    { text: 'Move a student while their counsellor has the record open in another tab. The other screen closes it at once.' },
    { text: 'Somebody leaves: stop Kabir’s access under People. Then share out all his students on the Team page in one step.' },
  ],
  manager: [
    { text: 'Isha is new. IT prepared the account, and it opens only when you or the team lead says yes. Approve or refuse it, stop somebody, give access back. Below stands what each role may do.', to: '/people', go: 'People' },
    { text: 'See where students are lost, without a single name.', to: '/business', go: 'Business' },
    { text: 'In Priya’s tab, change the end of the address to /business. The server refuses her, and the alert arrives here.', to: '/security', go: 'Security' },
    { text: 'Remove GGN-014 under Access. Everybody on it is signed out at once, you too. Then only IT can let it in again.', to: '/access', go: 'Access' },
    { text: 'Press Check the log. Every entry is chained to the one before it, so a change would show.', to: '/security', go: 'Security' },
    { text: 'Run the checks under “Try to break in” as Priya, then watch the alerts arrive here.' },
  ],
  it: [
    { text: 'Open this workspace in another browser or on a phone. It is refused and shows a six-digit number, and you and the manager get an alert.' },
    { text: 'Compare the number, then approve it here for chosen people only. Or refuse it, and that page says so.' },
    { text: 'Remove it again. Its screen clears at once.' },
    { text: 'Add a person under People. You only prepare the account. Approve it as Arjun or Neha, then try the start code: the person chooses a password that nobody else knows.' },
    { text: 'Connect a form under Website forms, then press Send a test enquiry. Priya has it a second later.' },
  ],
};
function Steps({ role, hero }: { role: Role; hero: string | null | undefined }) {
  const { base, api } = useSession();
  const [, go] = useLocation();
  const here = `${location.origin}/w/${api.workspace}`;
  return (
    <>
      {role === 'counsellor' && hero === null && <p className="mb-3 rounded-md bg-well px-3 py-2 text-sm">Aarav’s details were deleted in this workspace. To follow the first steps, open a new test workspace.</p>}
      <ol className="space-y-3">
        {STEPS[role].map((s, i) => (
          <li key={i} className="flex gap-3"><span className="w-4 shrink-0 text-right font-[600] text-leaf">{i + 1}</span><div>{s.text}{s.to && (hero || !s.to.includes('HERO')) && <Button size="sm" className="mt-1.5 flex" onClick={() => go(`${base}${s.to!.replace('HERO', hero ?? '')}`)}>{s.go}</Button>}</div></li>
        ))}
      </ol>
      {role === 'it' && location.protocol === 'https:' && <div className="mt-4 flex items-center gap-4"><Qr value={here} size={120} label="QR code for this workspace" /><p className="text-sm text-soft">Scan with a phone on mobile data. Even with the right password it gets nothing.</p></div>}
      <Button size="sm" kind="quiet" className="mt-3" icon={<ArrowSquareOut size={16} aria-hidden />} onClick={() => void window.open(here, '_blank', 'noopener')}>Sign in as another role</Button>
    </>
  );
}

function StudentSide({ gone }: { gone: boolean }) {
  const { api, me } = useSession();
  const queries = useQueryClient();
  const [path] = useLocation();
  const [link, setLink] = useState<{ url: string; name: string } | null>(null);
  const { busy, error, run } = useDo();
  // Whoever is open on the screen, or Aarav.
  const id = /\/(?:today|students|team)\/([^/]+)$/.exec(path)?.[1];
  const shown = id ? queries.getQueryData<StudentRecord>(['student', id])?.student : undefined;
  const name = shown ? firstName(shown.name) : 'Aarav';
  const make = async () => ({ url: (await api.tell<{ link: string }>('/demo/student', { studentId: shown?.id ?? null })).link, name });
  const phone = me.studentOrigin.startsWith('https:');
  if (gone && !shown) return <p>Open a student from your list first. Their private page then opens from here.</p>;
  return (
    <div className="space-y-3">
      <p>{name}'s private page works like the link a student receives. Put it next to this window and answer from there.</p>
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" busy={busy} icon={<ArrowSquareOut size={17} aria-hidden />} onClick={() => void run(async () => { const url = await openStudentPage(api, shown?.id ?? null); setLink(url ? { url, name } : null); })}>Open {name}'s page</Button>
        {phone && <Button busy={busy} onClick={() => void run(async () => setLink(await make()))}>Show a code for my phone</Button>}
      </div>
      {link && (phone ? <div className="flex items-center gap-4"><Qr value={link.url} size={150} label={`QR code for ${link.name}'s private page`} /><p className="text-sm text-soft">Opens {link.name}'s page. Works once, for 30 minutes.</p></div> : <a className="text-leaf underline [overflow-wrap:anywhere]" href={link.url} target="_blank" rel="noreferrer">Open {link.name}'s private page</a>)}
      {error && <p className="text-sm text-stop" role="alert">{error.message}</p>}
    </div>
  );
}

/** Two ways a new person arrives: they fill in the form, or they simply write. */
function Newcomers() {
  const { api, me } = useSession();
  const queries = useQueryClient();
  const [came, setCame] = useState<{ name: string; owner: string | null } | null>(null);
  const { busy, error, run } = useDo();
  const write = () => void run(async () => setCame(await api.tell<{ name: string; owner: string | null }>('/demo/stranger', { channel: 'whatsapp' }))).then(() => queries.invalidateQueries());
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button icon={<ArrowSquareOut size={17} aria-hidden />} onClick={() => void window.open(`${me.studentOrigin}/e/${api.workspace}`, '_blank', 'noopener')}>Open the enquiry form</Button>
        <Button busy={busy} icon={<WhatsappLogo size={17} aria-hidden />} onClick={write}>An unknown number writes on WhatsApp</Button>
      </div>
      {came && <p className="rounded-md bg-leaf-wash px-3 py-2 text-sm" role="status"><b>{came.name}</b> wrote. {came.owner ? `${came.owner} speaks their language and has the most room, so ${firstName(came.owner)} was asked first.` : 'Nobody is free right now, so the team lead sees them.'} Only WhatsApp is allowed until they agree to more.</p>}
      {error && <p className="text-sm text-stop" role="alert">{error.message}</p>}
    </div>
  );
}

function OfficeClock({ tools }: { tools: Tools | undefined }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const now = useOfficeNow(5_000);
  const { busy, error, run } = useDo();
  const move = (ms: number) => void run(() => api.tell('/demo/clock', { minutes: Math.max(1, Math.min(2880, Math.ceil(ms / MINUTE))) })).then(() => queries.invalidateQueries());
  const five = istAt(now, now < istAt(now, 0, 16 * 60 + 55) ? 0 : 1, 16 * 60 + 58);
  return (
    <div className="space-y-3">
      <p>It is <b>{dayAndTime(now, now)}</b> in this workspace{tools && Math.abs(tools.clockOffset) > MINUTE ? ', which runs on its own clock' : ''}. Moving on makes offers expire and scheduled messages go out.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" busy={busy} onClick={() => move(5 * MINUTE)}>5 minutes on</Button><Button size="sm" busy={busy} onClick={() => move(HOUR)}>1 hour on</Button><Button size="sm" busy={busy} onClick={() => move(five - now)}>Just before 5 pm{five - now > 12 * HOUR ? ' tomorrow' : ''}</Button><Button size="sm" busy={busy} onClick={() => move(DAY)}>1 day on</Button>
      </div>
      <p className="text-sm text-soft">Sign-in time limits and one-time links always use real time.</p>
      {error && <p className="text-sm text-stop" role="alert">{error.message}</p>}
    </div>
  );
}

const MOODS: Array<[Mood, string, string]> = [
  ['deliver', 'Deliver normally', 'Accepted, then delivered a second later'],
  ['refuse', 'Refuse the next message', 'Shown as not delivered, with the reason'],
  ['timeout', 'Go silent on the next message', 'Marked unknown and never sent twice'],
  ['repeat', 'Report the next delivery twice', 'The second report changes nothing'],
];
function Provider({ mood }: { mood: Mood }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const { busy, run } = useDo();
  return (
    <div className="space-y-1.5" role="radiogroup" aria-label="Next message">
      <p className="mb-2">Choose what happens to the next WhatsApp, SMS or email.</p>
      {MOODS.map(([value, label, note]) => (
        <button key={value} type="button" role="radio" aria-checked={mood === value} disabled={busy} onClick={() => void run(() => api.tell('/demo/provider', { next: value })).then(() => { void queries.invalidateQueries({ queryKey: ['tools'] }); toast('Now send a message to see it', 'plain'); })} className={cx('block w-full rounded-md border px-3 py-2 text-left', mood === value ? 'border-leaf bg-leaf-wash' : 'border-edge bg-white hover:border-leaf')}><span className="block font-[560]">{label}</span><span className="block text-sm text-soft">{note}</span></button>
      ))}
    </div>
  );
}

// ── Real requests to the real server, with its real answers ───────────────────

interface Attack { title: string; how: string; run: (api: StaffApi, tools: Tools) => Promise<Outcome> }
const proofFor = (api: StaffApi, path: string) => sign(api.identity, { method: 'GET', url: new URL(path, location.origin), body: '', sid: api.sid, at: serverNow() });
const ATTACKS: Attack[] = [
  { title: 'Use a stolen session cookie', how: 'The same request, without this browser’s signature', run: (api) => api.raw('GET', '/api/staff/me', undefined, { proof: null }) },
  { title: 'Repeat a captured request', how: 'One correctly signed request, sent twice', run: async (api) => { const proof = await proofFor(api, '/api/staff/me'); await api.raw('GET', '/api/staff/me', undefined, { proof }); return api.raw('GET', '/api/staff/me', undefined, { proof }); } },
  { title: 'Change a request after signing', how: 'Signed for one address, sent to another', run: async (api) => api.raw('GET', '/api/staff/students', undefined, { proof: await proofFor(api, '/api/staff/me') }) },
  { title: 'Open another team’s student', how: 'A real record that isn’t yours', run: (api, t) => api.raw('GET', `/api/staff/students/${t.outside}`) },
  { title: 'Ask for a phone number', how: 'No role has this permission', run: (api, t) => api.raw('GET', `/api/staff/students/${t.mine}/contact`) },
  { title: 'Export every student', how: 'Refused for everyone, and reported', run: (api) => api.raw('POST', '/api/staff/export') },
];
/** These two change a record, so they run only for Priya, on one of her own students. */
const OWNER_ATTACKS: Attack[] = [
  { title: 'Slip a number into a message', how: '“Call me on 98765 43210”', run: (api, t) => api.raw('POST', `/api/staff/students/${t.mine}/messages`, { clientId: crypto.randomUUID(), channel: 'chat', body: 'Call me on 98765 43210' }) },
  {
    title: 'Share without the student’s yes', how: 'A student’s details, straight to a university',
    run: async (api, t) => {
      const record = await api.get<StudentRecord>(`/students/${t.mine}`);
      const target = record.applications.find((a) => a.share !== 'agreed');
      if (!target) return { status: 0, body: { error: { message: 'Every student here has agreed to every request, so there is nothing to refuse.' } } };
      return api.raw('POST', `/api/staff/students/${t.mine}/applications/${target.id}/share`);
    },
  },
];
function Attacks({ tools }: { tools: Tools }) {
  const { api, me } = useSession();
  const list = me.id === 'priya' ? [...ATTACKS, ...OWNER_ATTACKS] : ATTACKS;
  const [answers, setAnswers] = useState<Record<string, Outcome>>({});
  const { busy, error, run } = useDo();
  const all = () => void run(async () => {
    setAnswers({});
    for (const a of list) {
      const answer = await a.run(api, tools);
      setAnswers((before) => ({ ...before, [a.title]: answer }));
    }
  });
  return (
    <div className="space-y-3">
      <p>These are real requests from this browser to the live server. Each one should be refused.</p>
      <Button kind="primary" busy={busy} onClick={all}>Run all {list.length} checks</Button>
      <ul className="space-y-2" aria-live="polite">
        {list.map((a) => {
          const answer = answers[a.title];
          const refused = !!answer && answer.status >= 400;
          return (
            <li key={a.title} className={cx('rounded-md border px-3 py-2', answer ? (refused ? 'border-leaf-line bg-leaf-wash' : 'border-stop-line bg-stop-tint') : 'border-line bg-white')}>
              <div className="flex items-start gap-2"><span className="flex-1"><b>{a.title}</b><span className="block text-sm text-soft">{a.how}</span></span>{refused && <span className="flex items-center gap-1 text-sm text-leaf"><CheckCircle size={16} weight="fill" aria-hidden /> Refused</span>}</div>
              {answer && <p className="mt-1 border-t border-line pt-1 text-sm">{answer.status ? <b>{answer.status} </b> : ''}{answer.body?.error?.message ?? 'The server allowed this.'}</p>}
            </li>
          );
        })}
      </ul>
      {error && <p className="text-sm text-stop" role="alert">{error.message}</p>}
      {Object.keys(answers).length > 0 && <p className="text-sm text-soft">Sign in as Arjun to see each attempt under Security.</p>}
    </div>
  );
}
