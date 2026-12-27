import { useEffect, useState } from 'react';
import { Button, Dialog } from '../ui/kit.tsx';
import { quietFor } from './lib/presence.ts';
import { useSession } from './lib/session.tsx';

const WARN = 60_000;
const TELL = 5 * 60_000;

/** A screen nobody is using says so, then signs itself out. The server keeps the same limit in case this page is gone. */
export function Unattended() {
  const { api, me } = useSession();
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const limit = me.idleMinutes * 60_000;
    const timer = setInterval(() => {
      const quiet = quietFor();
      if (quiet >= limit) return void api.leave();
      // Someone reading a long timeline sends nothing, so the server hears now and then that they are here.
      if (quiet < WARN && Date.now() - api.toldActive > TELL) void api.get('/me').catch(() => undefined);
      setLeft(quiet > limit - WARN ? Math.ceil((limit - quiet) / 1000) : null);
    }, 1000);
    return () => clearInterval(timer);
  }, [api, me.idleMinutes]);
  if (left === null) return null;
  return (
    <Dialog title="Are you still there?" onClose={() => setLeft(null)} footer={<><Button onClick={() => void api.leave()}>Sign out now</Button><Button kind="primary" onClick={() => setLeft(null)}>I'm here</Button></>}>
      <p role="timer">This screen signs out in <b>{left} s</b>, so student details are not left open.</p>
      <p className="text-soft">Move the mouse or press any key to stay. Text you typed but did not send will be cleared.</p>
    </Dialog>
  );
}
