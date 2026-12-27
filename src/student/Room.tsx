import { ChatCircleDots, DeviceMobile, SlidersHorizontal, type Icon } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Language } from '../shared/domain.ts';
import { useOfficeNow } from '../ui/clock.ts';
import { ApiError, Bones, Monogram, cx } from '../ui/kit.tsx';
import { StudentApi, listen, type StudentSession } from './api.ts';
import { CallSheet, PhoneRinging } from './CallSheet.tsx';
import { Chat } from './Chat.tsx';
import { Choices } from './Choices.tsx';
import { LanguageSwitch, Page } from './Page.tsx';
import { SamplePhone } from './SamplePhone.tsx';
import { speak, whenIn, type Say } from './words.ts';

export interface RoomProps {
  api: StudentApi;
  session: StudentSession;
  language: Language;
  t: Say;
  refresh: () => Promise<void>;
}
type Tab = 'chat' | 'choices' | 'phone';

/** The student's private page. It holds one conversation and the student's own decisions. */
export function Room({ workspace, gid }: { workspace: string; gid: string }) {
  const api = useMemo(() => new StudentApi(workspace, gid), [workspace, gid]);
  const [session, setSession] = useState<StudentSession | null>(null);
  const [over, setOver] = useState<ApiError | null>(null);
  const [live, setLive] = useState(true);
  const [language, setLanguage] = useState<Language | null>(null);
  const [tab, setTab] = useState<Tab>('chat');
  const [read, setRead] = useState<number | null>(null);
  const now = useOfficeNow();
  const busy = useRef(false);
  const again = useRef(false);

  // One read at a time. Changes that arrive meanwhile cause one more.
  const refresh = useCallback(async () => {
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    try {
      do {
        again.current = false;
        const next = await api.get<StudentSession>('/session');
        setSession(next);
        setOver(null);
      } while (again.current);
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 404)) { setSession(null); setOver(e); }
    } finally {
      busy.current = false;
    }
  }, [api]);
  useEffect(() => { void refresh(); return listen(api, () => void refresh(), setLive); }, [api, refresh]);

  const spoken = language ?? session?.language ?? 'en';
  const t = speak(spoken);
  useEffect(() => { document.documentElement.lang = spoken; }, [spoken]);
  const newest = session?.messages.at(-1)?.id ?? 0;
  useEffect(() => { if (tab === 'chat') setRead(newest); }, [tab, newest]);

  if (over) {
    const [title, note] = over.code === 'use_phone_link' ? [t('onPhone'), t('onPhoneNote')] : over.code === 'left' ? [t('left'), t('leftNote')] : [t('ended'), over.status === 401 ? t('leftNote') : over.message];
    return <Page language={spoken} onLanguage={setLanguage}><div className="py-16 text-center"><h1 className="text-xl">{title}</h1><p className="mt-2 text-soft">{note}</p></div></Page>;
  }
  if (!session) return <Page language={spoken}><Bones rows={6} className="px-0" /></Page>;

  const props: RoomProps = { api, session, language: spoken, t, refresh };
  const asks = session.sharing.filter((s) => s.state === 'pending').length + session.contacts.filter((c) => c.status === 'offered').length + session.permissions.filter((p) => p.at === null).length;
  const fresh = tab !== 'chat' && read !== null && session.messages.some((m) => m.id > read && !m.mine);
  const tabs: Array<[Tab, Icon, string, boolean]> = [['chat', ChatCircleDots, t('chat'), fresh], ['choices', SlidersHorizontal, t('choices'), asks > 0], ...(session.demo ? [['phone', DeviceMobile, t('phone'), !!session.phoneCall] as [Tab, Icon, string, boolean]] : [])];
  return (
    <div lang={spoken} className="relative mx-auto flex h-dvh max-w-[520px] flex-col overflow-clip bg-paper sm:border-x sm:border-line">
      <header className="flex items-center gap-3 border-b border-line bg-white px-4 py-3">
        {session.counsellor ? <Monogram name={session.counsellor} size={40} /> : <span className="flex size-10 items-center justify-center rounded-md bg-leaf-tint" aria-hidden><span className="size-2.5 animate-pulse-slow rounded-full bg-leaf" /></span>}
        <div className="min-w-0 flex-1">
          <h1 className="text-base leading-tight font-[600]">{session.counsellor ? t('withYou', { name: session.counsellor }) : t('finding')}</h1>
          <p className="truncate text-sm text-soft">{!live ? t('offline').split(/[.।]/)[0] : session.open ? 'EduCRM' : t('shut', { when: whenIn(spoken, session.nextOpen, now) })}</p>
        </div>
        <LanguageSwitch language={spoken} onChange={setLanguage} />
      </header>
      {session.phoneCall && <PhoneRinging {...props} />}
      <main className="min-h-0 flex-1">{tab === 'chat' ? <Chat {...props} now={now} onChoices={() => setTab('choices')} /> : tab === 'choices' ? <Choices {...props} now={now} onLeft={() => { setSession(null); setOver(new ApiError(401, 'left', '')); }} /> : <SamplePhone {...props} now={now} />}</main>
      <nav className="grid border-t border-line bg-white pb-[env(safe-area-inset-bottom)]" style={{ gridTemplateColumns: `repeat(${tabs.length}, 1fr)` }} aria-label="Pages">
        {tabs.map(([id, TabIcon, label, dot]) => (
          <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)} className={cx('relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-sm', tab === id ? 'font-[600] text-leaf' : 'text-soft')}>
            <span className="relative"><TabIcon size={23} weight={tab === id ? 'fill' : 'regular'} aria-hidden />{dot && <span className="absolute -top-0.5 -right-1.5 size-2.5 rounded-full bg-marigold ring-2 ring-white" role="img" aria-label={t('new')} />}</span>{label}
          </button>
        ))}
      </nav>
      <CallSheet {...props} />
    </div>
  );
}

export function Failed({ error, t }: { error: ApiError | null; t: Say }) {
  if (!error) return null;
  return <p className="text-sm text-stop" role="alert">{error.code === 'offline' ? t('offline') : error.message || t('trouble')}</p>;
}
