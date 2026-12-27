import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Route, Switch } from 'wouter';
import { Button, Empty, LoadAgain, Safe, Toasts } from '../ui/kit.tsx';
import '../ui/theme.css';
import { readConfig } from './lib/api.ts';
import { SessionProvider } from './lib/session.tsx';
import { Door } from './pages/Door.tsx';
import { Landing } from './pages/Landing.tsx';
import { OfficeStart, inOffice } from './pages/Setup.tsx';
import { Shell } from './Shell.tsx';

function App() {
  useEffect(() => { void readConfig().catch(() => undefined); }, []);
  return (
    <Toasts>
      <Switch>
        <Route path="/">{inOffice() ? <OfficeStart /> : <Landing />}</Route>
        {inOffice() && <Route path="/setup"><OfficeStart again /></Route>}
        <Route path="/w/:workspace">{(p) => <Door key={p.workspace} workspace={p.workspace} />}</Route>
        <Route path="/w/:workspace/:sid/*?">{(p) => <SessionProvider key={p.sid} workspace={p.workspace} sid={p.sid}><Shell /></SessionProvider>}</Route>
        <Route><Empty title="There is nothing at this address" action={<Button onClick={() => location.assign('/')}>Go to the start</Button>}>Check the link, or start again.</Empty></Route>
      </Switch>
    </Toasts>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><Safe instead={<LoadAgain />}><App /></Safe></StrictMode>);
