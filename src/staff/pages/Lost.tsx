import { Prohibit, SignOut, WifiSlash } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Mark } from '../../ui/Mark.tsx';
import { Button, useDo } from '../../ui/kit.tsx';
import { StaffApi, readConfig } from '../lib/api.ts';
import { forgetIdentity, identityFor } from '../lib/identity.ts';

const TITLE: Record<string, string> = {
  signed_out: 'You are signed out',
  session_ended: 'This session was ended',
  session_expired: 'Signed out after a quiet period',
  browser_revoked: 'This browser no longer has access',
  browser_not_yours: 'This browser belongs to someone else',
  browser_proof: "This browser couldn't prove who it is",
  account_off: 'You can no longer sign in here',
  network: 'Not an office network',
  no_workspace: 'This workspace has ended',
  offline: "Can't reach the server",
};

/** Shown the moment access ends. By then everything about students has been removed from the page. */
export function Lost({ code, message, workspace, onRetry }: { code: string; message: string; workspace: string; onRetry: () => void }) {
  const [, go] = useLocation();
  useEffect(() => { document.title = 'Signed out · EduCRM'; }, []);
  const Icon = code === 'network' || code === 'offline' ? WifiSlash : code === 'signed_out' || code === 'session_expired' ? SignOut : Prohibit;
  const door = () => go(`/w/${workspace}`);
  // In a test workspace the reviewer also acts as IT. In an office this stays shut until IT approves the new address.
  const [demo, setDemo] = useState(false);
  const reviewer = demo && code === 'network';
  useEffect(() => { if (code === 'network') void readConfig().then((c) => setDemo(c.demo)).catch(() => undefined); }, [code]);
  const { busy, error, run } = useDo();
  const approve = () => run(async () => {
    await new StaffApi(workspace, await identityFor(workspace)).tell('/demo/approve', { what: 'network' });
    onRetry();
  });
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-rail px-6 text-white on-dark">
      <Mark size={40} />
      <div className="max-w-md text-center" role="alert">
        <Icon size={34} className="mx-auto mb-3 text-marigold" aria-hidden />
        <h1 className="text-xl">{TITLE[code] ?? 'Access has ended'}</h1>
        <p className="mt-2 text-rail-soft">{message}</p>
        {code !== 'offline' && code !== 'no_workspace' && <p className="mt-1 text-rail-soft">Student details have been cleared from this screen.</p>}
        {reviewer && <p className="mt-4 text-rail-soft">Some internet providers switch between two addresses, so this can happen without you changing anything. In a test workspace you can approve the second one yourself.</p>}
        {error && <p className="mt-3 text-marigold">{error.message}</p>}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {reviewer && <Button kind="due" busy={busy} onClick={() => void approve()}>Approve this connection too</Button>}
        {(code === 'network' || code === 'offline') && <Button kind={reviewer ? 'plain' : 'due'} onClick={onRetry}>Check again</Button>}
        {code === 'no_workspace' ? (
          <Button kind="due" onClick={() => go('/')}>Open a new workspace</Button>
        ) : code === 'browser_revoked' || code === 'browser_proof' ? (
          <Button kind="due" onClick={() => void forgetIdentity(workspace).then(door)}>Register this browser again</Button>
        ) : (
          code !== 'offline' && !reviewer && <Button kind={code === 'network' ? 'plain' : 'due'} onClick={door}>Sign in</Button>
        )}
      </div>
    </main>
  );
}
