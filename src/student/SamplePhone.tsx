import { PaperPlaneRight } from '@phosphor-icons/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CHANNELS } from '../shared/domain.ts';
import { clockTime, dayName } from '../shared/time.ts';
import { CHANNEL_ICON } from '../ui/channels.tsx';
import { Button, cx, useDo } from '../ui/kit.tsx';
import { Failed, type RoomProps } from './Room.tsx';

interface Text { id: string; channel: 'whatsapp' | 'sms' | 'email'; direction: 'in' | 'out'; body: string; at: number }
const APPS = ['whatsapp', 'sms', 'email'] as const;

/** Only in test workspaces: the place where simulated WhatsApp, SMS and email arrive. */
export function SamplePhone({ api, session, t, now }: RoomProps & { now: number }) {
  const [app, setApp] = useState<(typeof APPS)[number]>('whatsapp');
  const [texts, setTexts] = useState<Text[] | null>(null);
  const [text, setText] = useState('');
  const { busy, error, run } = useDo();
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(() => api.get<{ messages: Text[] }>('/phone').then((r) => setTexts(r.messages)).catch(() => undefined), [api]);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 3_000); return () => clearInterval(timer); }, [load, session]);
  const shown = (texts ?? []).filter((m) => m.channel === app);
  useLayoutEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [shown.length, app]);
  const send = () => void run(async () => { await api.post('/phone/reply', { channel: app, text }); setText(''); await load(); });
  return (
    <div className="flex h-full flex-col bg-rail text-white on-dark">
      <p className="px-4 pt-3 text-sm text-rail-soft">{session.firstName}'s phone, for testing. Messages that would go to a real phone arrive here instead.</p>
      <div className="grid grid-cols-3 gap-1.5 px-4 pt-3" role="tablist">
        {APPS.map((a) => { const Icon = CHANNEL_ICON[a]; const n = (texts ?? []).filter((m) => m.channel === a).length; return <button key={a} type="button" role="tab" aria-selected={app === a} onClick={() => setApp(a)} className={cx('flex min-h-11 items-center justify-center gap-1.5 rounded-md text-sm', app === a ? 'bg-white font-[600] text-rail' : 'bg-white/8 text-rail-soft')}><Icon size={18} aria-hidden /> {CHANNELS[a]}{n > 0 && <span className="text-xs">{n}</span>}</button>; })}
      </div>
      <div className="scroll min-h-0 flex-1 px-4 py-4" tabIndex={0} role="log" aria-label={CHANNELS[app]}>
        <div className="flex min-h-full flex-col justify-end gap-2">
          {shown.length === 0 && <p className="m-auto max-w-[30ch] text-center text-rail-soft">{texts ? `No ${CHANNELS[app]} messages in this session yet. Send one from the counsellor's screen, or write first.` : ''}</p>}
          {shown.map((m) => (
            <div key={m.id} className={cx('max-w-[86%] rounded-lg px-3.5 py-2.5 whitespace-pre-wrap [overflow-wrap:anywhere]', m.direction === 'in' ? 'self-end bg-leaf text-white' : 'self-start bg-white text-ink')}>
              <Linked text={m.body} /><span className={cx('ml-2 text-xs whitespace-nowrap', m.direction === 'in' ? 'text-white/80' : 'text-soft')}>{dayName(m.at, now) === 'Today' ? '' : `${dayName(m.at, now)}, `}{clockTime(m.at)}</span>
            </div>
          ))}
          <div ref={end} />
        </div>
      </div>
      <form className="px-3 py-2.5" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send(); }}>
        {error && <div className="mb-2 rounded-md bg-stop-tint px-3 py-2"><Failed error={error} t={t} /></div>}
        <div className="flex gap-2">
          <input aria-label={`Reply by ${CHANNELS[app]}`} placeholder={`Reply by ${CHANNELS[app]}. Try “STOP”`} className="field min-h-12 text-ink" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" kind="due" busy={busy} disabled={!text.trim()} className="size-12 px-0" aria-label={t('sendMessage')} icon={<PaperPlaneRight size={20} weight="fill" aria-hidden />} />
        </div>
      </form>
    </div>
  );
}
function Linked({ text }: { text: string }) {
  const at = text.search(/https?:\/\//);
  if (at === -1) return text;
  const link = /^\S+/.exec(text.slice(at))![0];
  return <>{text.slice(0, at)}<a href={link} target="_blank" rel="noreferrer" className="text-leaf underline">{link.length > 44 ? `${link.slice(0, 41)}…` : link}</a>{text.slice(at + link.length)}</>;
}
