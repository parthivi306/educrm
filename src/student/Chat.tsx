import { ChatCircleDots, CheckCircle, PaperPlaneRight, PhoneSlash, Phone as PhoneIcon, ShieldCheck, SlidersHorizontal, VideoCamera } from '@phosphor-icons/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { findContacts } from '../shared/contacts.ts';
import { SHARE_FIELDS, type ShareField } from '../shared/domain.ts';
import { clockTime, fullDate } from '../shared/time.ts';
import { Button, cx, rupees, useDo } from '../ui/kit.tsx';
import { courseName, listed, talkTime } from '../ui/words.ts';
import type { StudentSession } from './api.ts';
import { Failed, type RoomProps } from './Room.tsx';
import { dayIn, fieldName } from './words.ts';

type Message = StudentSession['messages'][number];

export function Chat({ api, session, language, t, refresh, now, onChoices }: RoomProps & { now: number; onChoices: () => void }) {
  const [text, setText] = useState('');
  const clientId = useRef(crypto.randomUUID());
  const [hid, setHid] = useState(false);
  const { busy, error, run, clear } = useDo();
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const newest = session.messages.at(-1)?.id;
  useLayoutEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [newest]);
  useEffect(() => { const el = box.current; if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight + 2, 130)}px`; } }, [text]);

  const send = () => {
    if (!text.trim()) return;
    void run(async () => {
      await api.post('/messages', { clientId: clientId.current, text });
      setHid(findContacts(text).some((c) => c.kind !== 'handle'));
      setText('');
      clientId.current = crypto.randomUUID();
      await refresh();
    }).then(() => box.current?.focus());
  };
  const enquired = session.messages.some((m) => m.kind === 'enquiry');
  let day = '';
  return (
    <div className="flex h-full flex-col">
      <div className="scroll min-h-0 flex-1 px-4 py-4" role="log" aria-label={t('chat')} tabIndex={0}>
        <div className="flex min-h-full flex-col justify-end gap-2">
          {enquired && !session.messages.some((m) => m.by) && (
            <section aria-labelledby="next" className="mb-3 rounded-lg border border-line bg-white px-4 py-3.5">
              <h2 id="next" className="text-base">{t('next')}</h2>
              <ol className="mt-2.5 space-y-3">
                {([['next1', ChatCircleDots], ['next2', SlidersHorizontal], ['next3', ShieldCheck]] as const).map(([word, Mark]) => <li key={word} className="flex gap-3"><Mark size={21} weight="fill" className="mt-0.5 shrink-0 text-leaf" aria-hidden /><span>{t(word)}</span></li>)}
              </ol>
            </section>
          )}
          <p className="mx-auto mb-2 max-w-[36ch] text-center text-sm text-soft">{t(enquired ? 'hello' : 'welcomeBack', { name: session.firstName })}</p>
          {session.messages.map((m) => {
            const label = dayIn(language, m.at, now);
            const head = label !== day && label !== dayIn(language, now, now);
            day = label;
            return <div key={m.id} className="contents">{head && <p className="my-1 text-center text-sm text-soft">{label}</p>}<Bubble m={m} session={session} language={language} t={t} api={api} refresh={refresh} onChoices={onChoices} /></div>;
          })}
          {session.permissions.some((p) => p.at === null) && session.permissions.filter((p) => p.allowed).length < 2 && (
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-leaf-line bg-leaf-wash px-3.5 py-2.5"><p className="min-w-0 flex-1 basis-48">{t('askMore')}</p><Button size="sm" className="min-h-10" onClick={onChoices}>{t('choices')}</Button></div>
          )}
          {!session.messages.some((m) => m.mine && m.kind === 'message') && !text && (
            <section className="mt-3" aria-labelledby="starters">
              <h2 id="starters" className="mb-2 text-center text-sm font-normal text-soft">{t('starters')}</h2>
              <div className="flex flex-wrap justify-center gap-2">
                {(['start1', 'start2', 'start3', 'start4'] as const).map((word) => <Button key={word} className="min-h-11 rounded-full" onClick={() => { setText(t(word)); box.current?.focus(); }}>{t(word)}</Button>)}
              </div>
            </section>
          )}
          <div ref={end} />
        </div>
      </div>
      <form className="border-t border-line bg-white px-3 py-2.5" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {hid && <p className="mb-2 flex items-start gap-1.5 rounded-md bg-leaf-wash px-3 py-2 text-sm"><ShieldCheck size={17} className="mt-0.5 shrink-0 text-leaf" aria-hidden /> <span>{t('hiddenNumber')} <button type="button" className="text-leaf underline" onClick={onChoices}>{t('choices')}</button></span></p>}
        {error && <div className="mb-2"><Failed error={error} t={t} /></div>}
        <div className="flex items-end gap-2">
          <textarea ref={box} rows={1} aria-label={t('write')} placeholder={t('write')} maxLength={2000} className="field min-h-12 resize-none py-[11px]" value={text} onChange={(e) => { setText(e.target.value); setHid(false); if (error) clear(); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); send(); } }} />
          <Button type="submit" kind="primary" busy={busy} disabled={!text.trim()} className="size-12 px-0" aria-label={t('sendMessage')} icon={<PaperPlaneRight size={20} weight="fill" aria-hidden />} />
        </div>
      </form>
    </div>
  );
}

function Bubble({ m, session, language, t, api, refresh, onChoices }: { m: Message; onChoices: () => void } & RoomProps) {
  const time = <time className="ml-2 inline-block text-xs whitespace-nowrap text-soft">{clockTime(m.at)}</time>;
  const shell = (mine: boolean) => cx('max-w-[84%] rounded-lg px-3.5 py-2.5', mine ? 'self-end rounded-br-sm bg-leaf-tint' : 'self-start rounded-bl-sm border border-line bg-white');
  const act = useDo();
  if (m.kind === 'message') return <div className={cx(shell(m.mine), 'whitespace-pre-wrap [overflow-wrap:anywhere]')}>{m.body}{time}</div>;
  if (m.kind === 'application') return <div className={shell(true)}>{t('iWant', { uni: String(m.data['university']) })}{time}</div>;
  if (m.kind === 'enquiry' || m.kind === 'visit') return <div className={shell(true)}>{[courseName(String(m.data['course'] ?? '')), m.data['university'], m.data['language']].filter(Boolean).join(', ')}{time}</div>;
  if (m.kind === 'card')
    return (
      <div className="w-full max-w-[94%] self-start space-y-2">
        {(m.data['programmes'] as Array<{ id: string; university: string; title: string; fee: number; feeBasis: string; session: string; recognition: string; checkedAt: number | null; mode: string }>).map((p) => (
          <article key={p.id} className="rounded-lg border border-line bg-white px-4 py-3">
            <h2 className="font-[600]">{p.university}</h2>
            <p className="text-sm text-soft">{p.title}, {p.session}</p>
            <p className="mt-2 text-lg font-[600]">{rupees(p.fee)}</p>
            <p className="text-sm text-soft">{t('fee')}. {p.feeBasis.replace('Full programme, ', '')}</p>
            <p className={cx('mt-1.5 text-sm', p.recognition === 'listed' ? 'text-leaf' : 'text-due')}>{p.recognition === 'listed' && p.checkedAt ? `${t('checkedOn')} ${fullDate(p.checkedAt)}` : t('notChecked')}</p>
            {session.messages.some((x) => x.kind === 'application' && x.data['programmeId'] === p.id)
              ? <p className="mt-3 flex items-start gap-1.5 rounded-md bg-leaf-wash px-3 py-2"><CheckCircle size={20} weight="fill" className="mt-px shrink-0 text-leaf" aria-hidden /> {t('yourPick')}</p>
              : !session.closed && <Button className="mt-3 min-h-11 w-full" busy={act.busy} onClick={() => void act.run(() => api.post(`/programmes/${p.id}/pick`).then(refresh))}>{t('want')}</Button>}
          </article>
        ))}
        <Failed error={act.error} t={t} />
        {time}
      </div>
    );
  if (m.kind === 'share') {
    const ask = session.sharing.find((s) => s.id === m.data['applicationId']);
    const uni = String(m.data['university']);
    const state = String(m.data['state']);
    const fields = listed(((m.data['fields'] ?? []) as ShareField[]).map((f) => fieldName(language, f, SHARE_FIELDS[f])), t('and'));
    const newestAsk = session.messages.findLast((x) => x.kind === 'share' && x.data['applicationId'] === m.data['applicationId'])?.id === m.id;
    if (state === 'pending')
      return (
        <div className="w-full max-w-[94%] self-start rounded-lg border border-leaf-line bg-white px-4 py-3">
          <p className="font-[600]">{t('mayWeShare', { uni })}</p>
          <p className="mt-0.5 text-soft">{fields}</p>
          {ask?.state === 'pending' && newestAsk && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button kind="primary" className="min-h-11" busy={act.busy} onClick={() => void act.run(() => api.post(`/sharing/${ask.id}`, { agree: true, version: ask.version }).then(refresh))}>{t('agree')}</Button>
              <Button className="min-h-11" disabled={act.busy} onClick={() => void act.run(() => api.post(`/sharing/${ask.id}`, { agree: false, version: ask.version }).then(refresh))}>{t('decline')}</Button>
            </div>
          )}
          <Failed error={act.error} t={t} />
        </div>
      );
    const line = state === 'agreed' ? `${t('agreed')}: ${uni}` : state === 'shared' ? `${t('sharedOn')} ${fullDate(m.at)}: ${uni}` : state === 'declined' ? t('declined') : t(ask?.sharedAt ? 'withdrawnAfter' : 'withdrawn');
    return <button type="button" onClick={onChoices} className="mx-auto max-w-[90%] rounded-md bg-well px-3 py-1.5 text-center text-sm text-soft">{line}</button>;
  }
  if (m.kind === 'call') {
    const talked = Number(m.data['seconds'] ?? 0);
    const missed = m.data['state'] === 'missed';
    const Icon = missed ? PhoneSlash : m.data['callKind'] === 'video' ? VideoCamera : PhoneIcon;
    if (!talked && !missed) return null;
    return <p className="mx-auto flex items-center gap-1.5 rounded-md bg-well px-3 py-1.5 text-sm text-soft"><Icon size={16} aria-hidden /> {missed ? t('missedCall', { name: m.by ?? '' }) : `${t(m.data['callKind'] === 'video' ? 'videoCall' : 'voiceCall')}, ${talkTime(talked)}`}{time}</p>;
  }
  return null;
}
