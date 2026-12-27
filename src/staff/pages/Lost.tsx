import { Prohibit, SignOut, WifiSlash } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Mark } from '../../ui/Mark.tsx';
import { Button, useDo } from '../../ui/kit.tsx';
import { StaffApi, readConfig } from '../lib/api.ts';
import { forgetIdentity, identityFor, type Seat } from '../lib/identity.ts';
import { doorOf, openerOf, setUpIt } from '../lib/seat.ts';
import { SIGNED_OUT, openAs } from '../lib/windows.ts';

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
export function Lost({ code, message, workspace, seat, onRetry }: { code: string; message: string; workspace: string; seat: Seat; onRetry: () => void }) {
  const [, go] = useLocation();
  useEffect(() => { document.title = SIGNED_OUT; }, []);
  const Icon = code === 'network' || code === 'offline' ? WifiSlash : code === 'signed_out' || code === 'session_expired' ? SignOut : Prohibit;
  const door = () => go(doorOf(workspace, seat));
  // Another tab may have asked again already. A second new key would end that request.
  const askAgain = async () => {
    const seen = await new StaffApi(workspace, await identityFor(workspace, seat)).open<{ browser: { status: string } | null }>('/open/browser').catch(() => null);
    if (!seen?.browser || seen.browser.status === 'revoked') await forgetIdentity(workspace, seat);
    door();
  };
  // In a test workspace the reviewer also acts as IT and as the manager. In an office this stays shut until those two act.
  const [demo, setDemo] = useState(false);
  const reviewer = demo && code === 'network' && !!openerOf(workspace);
  const it = seat === 'it';
  const stopped = demo && code === 'account_off';
  useEffect(() => { if (code === 'network' || code === 'account_off') void readConfig().then((c) => setDemo(c.demo)).catch(() => undefined); }, [code]);
  const { busy, error, run } = useDo();
  const approve = () => run(async () => {
    await setUpIt(new StaffApi(workspace, await identityFor(workspace, seat)));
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
        {reviewer && <p className="mt-4 text-rail-soft">Some internet providers switch between two addresses, so this can happen without you changing anything. {it ? 'This is the IT approver’s own computer, so you can approve the second one here.' : 'Only the IT approver can approve the second one.'}</p>}
        {stopped && <p className="mt-4 text-rail-soft">In a test workspace you are the manager too. Under People, you can give access back.</p>}
        {error && <p className="mt-3 text-marigold">{error.message}</p>}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {reviewer && (it
          ? <Button kind="due" busy={busy} onClick={() => void approve()}>Approve this connection too</Button>
          : <Button kind="due" onClick={() => { if (!openAs(workspace, 'rahul')) go(`/w/${workspace}?as=rahul`); }}>Open the IT approver’s page</Button>)}
        {stopped && <Button kind="due" onClick={() => { if (!openAs(workspace, 'arjun')) go(`/w/${workspace}?as=arjun`); }}>Go to the manager</Button>}
        {(code === 'network' || code === 'offline') && <Button kind={reviewer ? 'plain' : 'due'} onClick={onRetry}>Check again</Button>}
        {code === 'no_workspace' ? (
          <Button kind="due" onClick={() => go('/')}>Open a new workspace</Button>
        ) : code === 'browser_revoked' || code === 'browser_proof' ? (
          <Button kind="due" onClick={() => void askAgain()}>Register this browser again</Button>
        ) : (
          code !== 'offline' && !reviewer && <Button kind={code === 'network' || stopped ? 'plain' : 'due'} onClick={door}>Sign in</Button>
        )}
      </div>
    </main>
  );
}
