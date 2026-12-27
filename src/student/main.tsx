import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch, useLocation } from 'wouter';
import { ApiError, Bones, Button, Safe, Toasts } from '../ui/kit.tsx';
import '../ui/theme.css';
import { StudentApi } from './api.ts';
import { Enquiry } from './Enquiry.tsx';
import { Page } from './Page.tsx';
import { Room } from './Room.tsx';
import { browserLanguage as language, speak } from './words.ts';

/** Trades a one-use link for a private session, then removes the token from the address bar. */
function Opening({ workspace }: { workspace: string }) {
  const [, go] = useLocation();
  const [failed, setFailed] = useState<ApiError | null>(null);
  const started = useRef(false);
  const t = speak(language);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = location.hash.slice(1);
    history.replaceState(null, '', location.pathname);
    new StudentApi(workspace).post<{ gid: string }>('/redeem', { token })
      .then(({ gid }) => go(`/c/${workspace}/${gid}`, { replace: true }))
      .catch((e: ApiError) => setFailed(e));
  }, [workspace, go]);
  return (
    <Page language={language}>
      {failed ? <div className="py-16 text-center"><h1 className="text-xl">{t(failed.status === 404 ? 'ended' : failed.status === 0 ? 'trouble' : 'linkUsed')}</h1><p className="mt-2 text-soft">{failed.status === 410 || failed.status === 422 ? t('linkUsedNote') : failed.message}</p></div>
        : <div role="status"><p className="text-center text-soft">{t('opening')}</p><Bones rows={4} className="px-0" /></div>}
    </Page>
  );
}
function App() {
  return (
    <Toasts>
      <Switch>
        <Route path="/e/:workspace">{(p) => <Enquiry workspace={p.workspace} desk={false} />}</Route>
        <Route path="/walk-in/:workspace">{(p) => <Enquiry workspace={p.workspace} desk />}</Route>
        <Route path="/i/:workspace">{(p) => <Opening workspace={p.workspace} />}</Route>
        <Route path="/c/:workspace/:gid">{(p) => <Room key={p.gid} workspace={p.workspace} gid={p.gid} />}</Route>
        <Route><Page language={language}><div className="py-16 text-center"><h1 className="text-xl">This page needs a link</h1><p className="mt-2 text-soft">Students open it from the enquiry form, or from a private link sent by their counsellor.</p></div></Page></Route>
      </Switch>
    </Toasts>
  );
}
const t = speak(language);
const broken = <Page language={language}><div className="py-16 text-center"><h1 className="text-xl">{t('trouble')}</h1><Button className="mt-4" onClick={() => location.reload()}>{t('loadAgain')}</Button></div></Page>;
createRoot(document.getElementById('root')!).render(<StrictMode><Safe instead={broken}><App /></Safe></StrictMode>);
