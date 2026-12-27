import { CheckCircle, LinkBreak, SealCheck, ShieldWarning } from '@phosphor-icons/react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearch } from 'wouter';
import { ALERTS, CHANNELS, type SendState } from '../../shared/domain.ts';
import { can } from '../../shared/policy.ts';
import { clockTime, dayAndTime } from '../../shared/time.ts';
import { useOfficeNow } from '../../ui/clock.ts';
import { Bones, Button, Dialog, Empty, Field, Notice, Tag, Wide, cx, useDo, useToast } from '../../ui/kit.tsx';
import { firstName, plural } from '../../ui/words.ts';
import { requestRef } from '../Denied.tsx';
import { ACTION_GROUPS, actionName, reasonName } from '../lib/log.ts';
import { useSession } from '../lib/session.tsx';
import { Tabs } from '../Tabs.tsx';
import type { ActionEvidence, Alert, AuditRow, AuditView, Stop } from '../lib/types.ts';
import { StateTag } from '../record/TimelineItem.tsx';

type Tab = 'alerts' | 'log' | 'stops';

/** Who tried what, and whether the protections held. */
export default function Security() {
  const { api, me } = useSession();
  const log = can(me.role, 'audit.read');
  const person = new URLSearchParams(useSearch()).get('person') ?? '';
  const [chosen, setTab] = useState<Tab | null>(log && person ? 'log' : null);
  const [evidence, setEvidence] = useState<string | null>(null);
  /** Whose entries the log starts with. */
  const [read, setRead] = useState(person);
  const { data, error, refetch } = useQuery({ queryKey: ['alerts'], queryFn: () => api.get<{ now: number; alerts: Alert[]; stops: Stop[] }>('/alerts') });
  const open = data?.alerts.filter((a) => a.open) ?? [];
  // With nothing to handle, a manager starts on the log. The choice is made once, so a new alert never moves the page.
  const quiet = log && data && !data.alerts.length;
  useEffect(() => { if (data) setTab((t) => t ?? (quiet ? 'log' : 'alerts')); }, [data, quiet]);
  const tab = chosen ?? 'alerts';
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto max-w-[1080px]">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div><h1 className="text-xl">{!data ? 'Security' : open.length ? `${plural(open.length, 'alert')} to look at` : 'Nothing needs your attention'}</h1><p className="text-soft">Students appear as references, never by name, so this page is no way around the access rules.</p></div>
          {log && <Verify />}
        </div>
        <div className="mt-5"><Tabs<Tab> label="Security" now={tab} onPick={setTab} tabs={[['alerts', 'Alerts', open.length], ...(log ? [['log', 'Activity log'], ['stops', 'Stopped messages']] as Array<[Tab, string]> : [])]} /></div>
        <div className="pt-4">
          {error && !data ? <Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice> : !data || !chosen ? <Bones rows={5} className="px-0" /> : tab === 'alerts' ? (
            data.alerts.length === 0 ? <Empty icon={<SealCheck size={34} weight="fill" />} title="No alerts">Refused exports, unknown browsers, repeated requests and other attempts will show up here as they happen.</Empty> : <ul className="space-y-2.5">{data.alerts.map((a) => <AlertCard key={a.id} a={a} onEvidence={log ? setEvidence : undefined} onLog={log ? () => { setRead(a.staffId ?? ''); setTab('log'); } : undefined} />)}</ul>
          ) : tab === 'stops' ? (
            data.stops.length === 0 ? <Empty title="No message has been stopped">When a student withdraws permission, scheduled messages are stopped at the moment of sending and listed here.</Empty> : (
              <ul className="divide-y divide-line border-y border-line">{data.stops.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-3 py-3"><StateTag state={s.state as SendState} /><span className="min-w-0 flex-1">{CHANNELS[s.channel]} message{s.reason ? `. ${s.reason}` : ''}</span><span className="text-sm text-soft">{dayAndTime(s.at, data.now)}</span><Button size="sm" onClick={() => setEvidence(s.id)}>See the evidence</Button></li>)}</ul>
            )
          ) : <Log key={read} person={read} />}
        </div>
      </div>
      {evidence && <Evidence id={evidence} onClose={() => setEvidence(null)} />}
    </div>
  );
}

function Verify() {
  const { api } = useSession();
  const { busy, error, run } = useDo();
  const [result, setResult] = useState<{ ok: boolean; checked: number; brokenAt: number | null } | null>(null);
  return (
    <div className="flex max-w-md flex-wrap items-center justify-end gap-3" aria-live="polite">
      {result && <span className={cx('flex items-center gap-1.5 text-sm', result.ok ? 'text-leaf' : 'text-stop')}>{result.ok ? <CheckCircle size={18} weight="fill" aria-hidden /> : <LinkBreak size={18} weight="bold" aria-hidden />}{result.ok ? `${result.checked.toLocaleString('en-IN')} entries checked. None was changed or removed.` : `The chain breaks at entry ${result.brokenAt}.`}</span>}
      {error && <span className="text-sm text-stop">{error.message}</span>}
      <Button busy={busy} icon={<SealCheck size={18} aria-hidden />} onClick={() => void run(async () => setResult(await api.post('/audit/verify')))}>Check the log</Button>
    </div>
  );
}

function AlertCard({ a, onEvidence, onLog }: { a: Alert; onEvidence?: ((id: string) => void) | undefined; onLog?: (() => void) | undefined }) {
  const now = useOfficeNow();
  const [doing, setDoing] = useState<'resolve' | 'browser' | 'sessions' | null>(null);
  const facts = [a.staff && `Account: ${a.staff}`, a.student, a.device && `Browser: ${a.device}`, a.deviceId && `Request ${requestRef(a.deviceId)}`, a.network && `From ${a.network}`].filter(Boolean);
  return (
    <li className={cx('rounded-lg border px-4 py-3.5', a.open ? 'border-due-line bg-white' : 'border-line')}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {a.open ? <ShieldWarning size={22} weight="fill" className="mt-0.5 text-due" aria-hidden /> : <CheckCircle size={22} className="mt-0.5 text-soft" aria-hidden />}
        <div className="min-w-0 flex-1 basis-72">
          <h2 className={cx(!a.open && 'text-soft')}>{ALERTS[a.kind] ?? a.kind}{a.count > 1 && <span className="font-normal text-soft">, {a.count} times</span>}</h2>
          <p className="text-sm text-soft">{facts.join('. ')}</p>
          {a.resolution && <p className="mt-1 text-sm">{a.resolver ? `Handled by ${firstName(a.resolver)}` : 'Settled'}: {a.resolution}</p>}
        </div>
        <time className="text-sm text-soft">{dayAndTime(a.lastAt, now)}</time>
        {a.open && (
          <div className="flex basis-full flex-wrap gap-2 pl-[38px]">
            <Button size="sm" kind="primary" onClick={() => setDoing('resolve')}>Mark as handled</Button>
            {a.actionId && onEvidence && <Button size="sm" onClick={() => onEvidence(a.actionId!)}>See the evidence</Button>}
            {onLog && a.staffId && <Button size="sm" onClick={onLog}>See {firstName(a.staff ?? '')} in the log</Button>}
            {a.deviceId && a.kind !== 'revoked_browser' && a.kind !== 'wrong_role' && <Button size="sm" onClick={() => setDoing('browser')}>Remove this browser</Button>}
            {a.staffId && <Button size="sm" onClick={() => setDoing('sessions')}>Sign {firstName(a.staff ?? '')} out everywhere</Button>}
          </div>
        )}
      </div>
      {doing && <WhyDialog onClose={() => setDoing(null)}
        title={doing === 'resolve' ? 'What did you find?' : doing === 'browser' ? `Remove ${a.device}?` : `Sign ${a.staff} out everywhere?`}
        text={doing === 'resolve' ? 'Kept with the alert.' : doing === 'browser' ? 'Everyone using it is signed out at once and their screens are cleared. It can only return as a new request.' : 'Their screens are cleared at once. They can sign in again from a registered browser.'}
        path={doing === 'resolve' ? `/alerts/${a.id}/resolve` : doing === 'browser' ? `/devices/${a.deviceId}/revoke` : `/people/${a.staffId}/end-sessions`}
        field={doing === 'resolve' ? 'note' : 'why'} action={doing === 'resolve' ? 'Mark as handled' : doing === 'browser' ? 'Remove browser' : 'Sign out'} danger={doing !== 'resolve'} />}
    </li>
  );
}

export function WhyDialog({ title, text, path, field, action, danger, onClose }: { title: string; text: string; path: string; field: 'note' | 'why'; action: string; danger?: boolean; onClose: () => void }) {
  const { api } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const [why, setWhy] = useState('');
  const { busy, error, run } = useDo();
  return (
    <Dialog title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind={danger ? 'danger' : 'primary'} busy={busy} disabled={!why.trim()} onClick={() => void run(() => api.post(path, { [field]: why })).then((ok) => { void queries.invalidateQueries(); if (ok) { toast('Done'); onClose(); } })}>{action}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Field label="Reason" hint={text}>{(id, by) => <input id={id} aria-describedby={by} className="field" maxLength={200} value={why} onChange={(e) => setWhy(e.target.value)} autoFocus />}</Field>
    </Dialog>
  );
}

// ── The activity log ──────────────────────────────────────────────────────────

const RESULT: Record<string, { word: string; tone: 'plain' | 'stop' | 'good' }> = { allowed: { word: 'Allowed', tone: 'good' }, refused: { word: 'Refused', tone: 'stop' }, done: { word: 'Done', tone: 'plain' } };

function Log({ person }: { person: string }) {
  const { api } = useSession();
  const [filter, setFilter] = useState({ person, action: '', decision: '', student: '' });
  const [student, setStudent] = useState('');
  const [older, setOlder] = useState<AuditRow[]>([]);
  /** Where the next older page starts. Undefined until one has been asked for. */
  const [from, setFrom] = useState<number | null | undefined>();
  const next = useDo();
  useEffect(() => { const t = setTimeout(() => setFilter((f) => (f.student === student ? f : { ...f, student })), 300); return () => clearTimeout(t); }, [student]);
  useEffect(() => { setOlder([]); setFrom(undefined); }, [filter]);
  const query = (before?: number) => `/audit?${new URLSearchParams({ ...filter, ...(before ? { before: String(before) } : {}) })}`;
  const { data, error, isPlaceholderData } = useQuery({ queryKey: ['audit', filter], queryFn: () => api.get<AuditView>(query()), placeholderData: keepPreviousData, staleTime: 15_000 });
  const rows = data ? [...data.rows, ...older.filter((o) => o.seq < (data.rows.at(-1)?.seq ?? Infinity))] : [];
  const set = (patch: Partial<typeof filter>) => setFilter({ ...filter, ...patch });
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <select aria-label="Person" className="field w-44" value={filter.person} onChange={(e) => set({ person: e.target.value })}><option value="">Everyone</option>{data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <select aria-label="Kind of activity" className="field w-52" value={filter.action} onChange={(e) => set({ action: e.target.value })}>{ACTION_GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select aria-label="Result" className="field w-36" value={filter.decision} onChange={(e) => set({ decision: e.target.value })}><option value="">Any result</option><option value="allowed">Allowed</option><option value="refused">Refused</option><option value="done">Done</option></select>
        <input aria-label="Student reference" placeholder="Student reference" className="field w-44" maxLength={14} value={student} onChange={(e) => setStudent(e.target.value)} />
        {data && <span className="ml-auto self-center text-sm text-soft">{data.total.toLocaleString('en-IN')} entries in all</span>}
      </div>
      {error && !data ? <Notice tone="stop">{error.message}</Notice> : !data ? <Bones rows={6} className="px-0" /> : rows.length === 0 && !(from === undefined ? data.older : from) ? <Empty title="Nothing matches">Try a wider filter.</Empty> : (
        <Wide label="Activity log" className={cx('transition-opacity', isPlaceholderData && 'opacity-60')}>
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b border-edge text-left text-soft"><th className="py-2 pr-3 font-normal">When</th><th className="py-2 pr-3 font-normal">Who</th><th className="py-2 pr-3 font-normal">What</th><th className="py-2 pr-3 font-normal">About</th><th className="py-2 pr-3 font-normal">From</th><th className="py-2 font-normal">Result</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const listed = Array.isArray(r.detail['students']) ? (r.detail['students'] as string[]) : null;
                return (
                  <tr key={r.seq} className="border-b border-line align-top">
                    <td className="py-2 pr-3 whitespace-nowrap text-soft" title={`Entry ${r.seq}`}>{dayAndTime(r.at, data.now).replace(/^Today, /, '')}</td>
                    <td className="py-2 pr-3 font-[560]">{r.byKind === 'system' ? 'EduCRM' : r.byKind === 'provider' ? 'Message provider' : r.byKind === 'visitor' ? 'Not signed in' : r.by}</td>
                    <td className="py-2 pr-3">{actionName(r.action)}{r.reason && <span className="text-soft">, {reasonName(r.reason)}</span>}</td>
                    <td className="py-2 pr-3 text-soft">{r.target ?? (listed ? <span title={listed.join(', ')}>{plural(listed.length, 'student')}</span> : '')}</td>
                    <td className="py-2 pr-3 text-soft">{r.network ?? ''}</td>
                    <td className="py-2"><Tag tone={RESULT[r.decision]?.tone ?? 'plain'}>{RESULT[r.decision]?.word ?? r.decision}</Tag></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {(from === undefined ? data.older : from) && <div className="py-3 text-center"><Button size="sm" busy={next.busy} onClick={() => void next.run(async () => { const page = await api.get<AuditView>(query((from === undefined ? data.older : from)!)); setOlder([...older, ...page.rows]); setFrom(page.older); })}>Show older entries</Button></div>}
        </Wide>
      )}
    </>
  );
}

/** Proof from the server's own counters that a stopped message never left. */
function Evidence({ id, onClose }: { id: string; onClose: () => void }) {
  const { api } = useSession();
  const { data: a, error } = useQuery({ queryKey: ['action', id], queryFn: () => api.get<ActionEvidence>(`/actions/${id}`) });
  const at = (ms: number | null) => (ms ? clockTime(ms) : 'Never');
  return (
    <Dialog title="What happened to this message" onClose={onClose}>
      {error ? <Notice tone="stop">{error.message}</Notice> : !a ? <Bones rows={4} className="p-0" /> : (
        <>
          <div className="flex flex-wrap items-center gap-2"><StateTag state={a.state as SendState} /><span>{CHANNELS[a.channel]} message by {a.by} to {a.student}{a.reason ? `. ${a.reason}` : ''}</span></div>
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-md border border-line px-3.5 py-3"><dt className="text-sm text-soft">Times the contact was read</dt><dd className={cx('text-2xl font-[600]', a.contactLookups === 0 && 'text-leaf')}>{a.contactLookups}</dd></div>
            <div className="rounded-md border border-line px-3.5 py-3"><dt className="text-sm text-soft">Times a provider was called</dt><dd className={cx('text-2xl font-[600]', a.providerCalls === 0 && 'text-leaf')}>{a.providerCalls}</dd></div>
          </dl>
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1 text-sm"><dt className="text-soft">Written</dt><dd>{at(a.createdAt)}</dd><dt className="text-soft">Due</dt><dd>{at(a.dueAt)}</dd><dt className="text-soft">Sent</dt><dd>{at(a.sentAt)}</dd><dt className="text-soft">Settled</dt><dd>{at(a.settledAt)}</dd></dl>
          {a.log.length > 0 && <ol className="space-y-1 border-t border-line pt-3 text-sm">{a.log.map((l) => <li key={l.seq} className="flex gap-3"><span className="w-20 shrink-0 text-soft">{clockTime(l.at)}</span><span>{actionName(l.action)}: {RESULT[l.decision]?.word.toLowerCase()}{l.reason ? `, ${reasonName(l.reason)}` : ''}</span></li>)}</ol>}
        </>
      )}
    </Dialog>
  );
}
