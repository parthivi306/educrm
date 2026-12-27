import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { ROLE_LABEL, can } from '../shared/policy.ts';
import { Button, Notice } from '../ui/kit.tsx';
import { plural } from '../ui/words.ts';
import { useSession } from './lib/session.tsx';
import type { PeopleView } from './lib/types.ts';

/** Everybody this person answers for. One reading serves the menu, the notice and the page. */
export function usePeople(every?: number) {
  const { api, me } = useSession();
  return useQuery({ queryKey: ['people'], queryFn: () => api.get<PeopleView>('/people'), enabled: can(me.role, 'people.read'), staleTime: 15_000, ...(every ? { refetchInterval: every } : {}) });
}

/** On the page a manager or a team lead starts on, so that nobody waits unnoticed. */
export function WaitingForYes({ className }: { className?: string }) {
  const { base } = useSession();
  const [, go] = useLocation();
  const asks = usePeople().data?.asks ?? [];
  const first = asks[0];
  if (!first) return null;
  return (
    <div className={className}>
      <Notice tone="due" title={asks.length === 1 ? `${first.name} waits for your yes` : `${plural(asks.length, 'person', 'people')} wait for your yes`} action={<Button size="sm" kind="primary" onClick={() => go(`${base}/people`)}>Decide</Button>}>
        {asks.length === 1 ? `${ROLE_LABEL[first.role]}${first.team ? `, ${first.team}` : ''}. The account stays shut until then.` : 'Their accounts stay as they are until then.'}
      </Notice>
    </div>
  );
}
