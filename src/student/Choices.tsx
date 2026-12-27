import { LockKey } from '@phosphor-icons/react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { SHARE_FIELDS, type ShareField } from '../shared/domain.ts';
import { fullDate } from '../shared/time.ts';
import { Button, Field, cx, useDo } from '../ui/kit.tsx';
import { listed } from '../ui/words.ts';
import { Failed, type RoomProps } from './Room.tsx';
import { fieldName, type Say } from './words.ts';

/** Permission belongs to the student. These switches are the only place it can be changed. */
export function Choices({ api, session, language, t, refresh, finish }: RoomProps & { now: number; finish: (how: 'left' | 'erased') => Promise<void> }) {
  const [pending, setPending] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [email, setEmail] = useState('');
  const [erasing, setErasing] = useState(false);
  const { busy, error, run, clear } = useDo();
  const act = (key: string, work: () => Promise<unknown>) => { setPending(key); return run(async () => { await work(); await refresh(); }).finally(() => setPending(null)); };
  const end = (how: 'left' | 'erased') => { setPending(how); void run(() => finish(how)).finally(() => setPending(null)); };
  const offered = session.contacts.filter((c) => c.status === 'offered');
  const active = session.contacts.filter((c) => c.status === 'active');
  return (
    <div className="scroll h-full space-y-8 px-5 py-6">
      {offered.map((c) => (
        <section key={c.ref} className="rounded-lg border border-due-line bg-due-tint p-4">
          <p>{t('offeredNew', { what: c.masked })}</p>
          <div className="mt-3 flex flex-wrap gap-2"><Button kind="primary" className="min-h-11" busy={pending === c.ref} onClick={() => void act(c.ref, () => api.post(`/contacts/${c.ref}`, { use: true }))}>{t('useNew')}</Button><Button className="min-h-11" disabled={busy} onClick={() => void act(c.ref, () => api.post(`/contacts/${c.ref}`, { use: false }))}>{t('keepOld')}</Button></div>
        </section>
      ))}
      <Failed error={erasing ? null : error} t={t} />
      <Group title={t('mayContact')} note={t('mayContactNote')}>
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-white">
          {session.permissions.map((p) => (
            <li key={p.channel}>
              <button type="button" role="switch" aria-checked={p.allowed} disabled={busy} onClick={() => void act(p.channel, () => api.post('/permissions', { channel: p.channel, allow: !p.allowed }))} className="flex min-h-14 w-full items-center justify-between gap-4 px-4 text-left disabled:opacity-70">
                <span className="font-[560]">{t(p.channel)}</span>
                <span className="flex items-center gap-2.5"><span className={cx('text-sm', p.allowed ? 'text-leaf' : 'text-soft')}>{t(p.allowed ? 'on' : 'off')}</span>
                  <span className={cx('relative h-7 w-12 rounded-full transition-colors', p.allowed ? 'bg-leaf' : 'bg-edge')} aria-hidden><span className={cx('absolute top-1 left-1 size-5 rounded-full bg-white transition-transform', p.allowed && 'translate-x-5')} /></span></span>
              </button>
            </li>
          ))}
        </ul>
      </Group>
      <Group title={t('sharing')}>
        {session.sharing.length === 0 ? <p className="text-soft">{t('sharingNone')}</p> : (
          <ul className="space-y-3">
            {session.sharing.map((s) => {
              const fields = listed(s.fields.map((f) => fieldName(language, f, SHARE_FIELDS[f as ShareField])), t('and'));
              const answer = (agree: boolean) => void act(s.id, () => api.post(`/sharing/${s.id}`, { agree, version: s.version }));
              return (
                <li key={s.id} className={cx('rounded-lg border bg-white p-4', s.state === 'pending' ? 'border-leaf' : 'border-line')}>
                  <h3 className="font-[600]">{s.university}</h3>
                  <p className="text-sm text-soft">{fields}</p>
                  <p className="mt-2">{s.state === 'pending' ? t('mayWeShare', { uni: s.university }) : s.state === 'agreed' ? `${t('agreed')}${s.sharedAt ? `. ${t('sharedOn')} ${fullDate(s.sharedAt)}` : ''}` : s.state === 'declined' ? t('declined') : t(s.sharedAt ? 'withdrawnAfter' : 'withdrawn')}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {s.state === 'pending' ? <><Button kind="primary" className="min-h-11" busy={pending === s.id} onClick={() => answer(true)}>{t('agree')}</Button><Button className="min-h-11" disabled={busy} onClick={() => answer(false)}>{t('decline')}</Button></>
                      : s.state === 'agreed' ? <Button className="min-h-11" busy={pending === s.id} onClick={() => answer(false)}>{t('takeBack')}</Button> : <Button className="min-h-11" busy={pending === s.id} onClick={() => answer(true)}>{t('allowAgain')}</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Group>
      <Group title={t('yourDetails')} note={t('detailsNote')}>
        <ul className="space-y-1.5">{active.map((c) => <li key={c.ref} className="flex items-center gap-2"><LockKey size={16} className="text-leaf" aria-hidden /> {c.masked}</li>)}</ul>
        {adding ? (
          <form className="mt-3 flex items-end gap-2" noValidate onSubmit={(e) => { e.preventDefault(); void act('email', () => api.post('/email', { email })).then((ok) => { if (ok) { setAdding(false); setEmail(''); } }); }}>
            <Field label={t('email')} className="flex-1">{(id) => <input id={id} type="email" autoComplete="email" className="field min-h-12" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}</Field>
            <Button type="submit" kind="primary" className="min-h-12" busy={pending === 'email'} disabled={!email.trim()}>{t('save')}</Button>
          </form>
        ) : <Button className="mt-3 min-h-11" onClick={() => setAdding(true)}>{t(active.some((c) => c.kind === 'email') ? 'changeEmail' : 'addEmail')}</Button>}
      </Group>
      <section className="border-t border-line pt-5">
        <Button className="min-h-11" busy={pending === 'left'} onClick={() => end('left')}>{t('leave')}</Button>
        <p className="mt-2 text-sm text-soft">{t('leaveNote')}</p>
      </section>
      <section className="border-t border-line pt-5"><Erase t={t} asking={erasing} setAsking={(ask) => { clear(); setErasing(ask); }} busy={pending === 'erased'} failed={!!error} onSure={() => end('erased')} /></section>
    </div>
  );
}
/** Asks once more, and starts on the safe answer. */
function Erase({ t, asking, setAsking, busy, failed, onSure }: { t: Say; asking: boolean; setAsking: (ask: boolean) => void; busy: boolean; failed: boolean; onSure: () => void }) {
  const id = useId();
  const kept = useRef(false);
  if (!asking) {
    return (
      <>
        <Button className="min-h-11" autoFocus={kept.current} onClick={() => setAsking(true)}>{t('erase')}</Button>
        <p className="mt-2 text-sm text-soft">{t('eraseNote')}</p>
      </>
    );
  }
  return (
    <div role="group" aria-labelledby={id} aria-describedby={`${id}n`} className="rounded-lg border border-stop-line bg-stop-tint p-4">
      <h2 id={id} className="text-lg">{t('eraseSure')}</h2>
      <p id={`${id}n`} className="mt-1">{t('eraseSureNote')}</p>
      {failed && <p className="mt-2 text-sm text-stop" role="alert">{t('trouble')}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button className="min-h-11" autoFocus disabled={busy} onClick={() => { kept.current = true; setAsking(false); }}>{t('eraseNo')}</Button>
        <Button kind="danger" className="min-h-11" busy={busy} onClick={onSure}>{t('eraseYes')}</Button>
      </div>
    </div>
  );
}
function Group({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <section><h2 className="text-lg">{title}</h2>{note && <p className="text-sm text-soft">{note}</p>}<div className="mt-3">{children}</div></section>;
}
