import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, Bones } from '../../ui/kit.tsx';
import { Lost } from '../pages/Lost.tsx';
import { StaffApi } from './api.ts';
import { clearDrafts } from './drafts.ts';
import { identityFor } from './identity.ts';
import { connectLive, type LiveState } from './live.ts';
import { seatOf } from './seat.ts';
import type { Me } from './types.ts';

interface Session {
  api: StaffApi;
  me: Me;
  live: LiveState;
  /** The path in front of every page of this signed-in tab. */
  base: string;
}
const SessionContext = createContext<Session | null>(null);
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Used outside a session');
  return session;
}

const makeQueries = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 4_000,
        // Coming back to this tab reads again only what changed meanwhile, or what is old.
        refetchOnWindowFocus: (query) => query.state.isInvalidated || Date.now() - query.state.dataUpdatedAt > 300_000,
        gcTime: 60_000,
        retry: (count, error) => count < 2 && error instanceof ApiError && (error.status === 0 || error.status >= 500),
      },
    },
  });

/** Everything below this holds student data. When access ends, all of it is thrown away. */
export function SessionProvider({ workspace, sid, children }: { workspace: string; sid: string; children: ReactNode }) {
  const [api, setApi] = useState<StaffApi | null>(null);
  const [lost, setLost] = useState<{ code: string; message: string } | null>(null);
  const [round, setRound] = useState(0);
  const queries = useMemo(makeQueries, [workspace, sid, round]);

  useEffect(() => {
    let current = true;
    void identityFor(workspace, seatOf(sid)).then((identity) => {
      if (!current) return;
      const made = new StaffApi(workspace, identity);
      made.sid = sid;
      made.onLost = (code, message) => {
        if (!current) return;
        queries.clear();
        clearDrafts();
        setLost({ code, message });
      };
      setApi(made);
    });
    return () => {
      current = false;
    };
  }, [workspace, sid, queries]);

  if (lost) {
    return <Lost {...lost} workspace={workspace} seat={seatOf(sid)} onRetry={() => { setLost(null); setApi(null); setRound(round + 1); }} />;
  }
  if (!api) return <Bones className="mx-auto max-w-lg pt-24" />;
  return (
    <QueryClientProvider client={queries}>
      <Ready key={round} api={api} queries={queries} base={`/w/${workspace}/${sid}`}>{children}</Ready>
    </QueryClientProvider>
  );
}

function Ready({ api, queries, base, children }: { api: StaffApi; queries: QueryClient; base: string; children: ReactNode }) {
  const [live, setLive] = useState<LiveState>('connecting');
  const { data: me, error, refetch } = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/me'), staleTime: 60_000 });
  const known = !!me;
  useEffect(() => (known ? connectLive(api, queries, setLive) : undefined), [api, queries, known]);
  // While the live line is down, screens ask for themselves instead of going stale quietly.
  useEffect(() => {
    if (live !== 'paused') return;
    const timer = setInterval(() => void queries.invalidateQueries(), 15_000);
    return () => clearInterval(timer);
  }, [live, queries]);
  const session = useMemo(() => (me ? { api, me, live, base } : null), [api, me, live, base]);
  if (error && !me) return <Lost code={(error as ApiError).code} message={error.message} workspace={api.workspace} seat={seatOf(api.sid)} onRetry={() => void refetch()} />;
  if (!session) return <Bones className="mx-auto max-w-lg pt-24" />;
  return <SessionContext value={session}>{children}</SessionContext>;
}
