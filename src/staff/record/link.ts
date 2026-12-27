import { useQueryClient } from '@tanstack/react-query';
import { useDo, useToast } from '../../ui/kit.tsx';
import { channelVia } from '../../ui/words.ts';
import { newClientId } from '../lib/api.ts';
import { refresh } from '../lib/refresh.ts';
import { useSession } from '../lib/session.tsx';
import type { StudentRecord } from '../lib/types.ts';

/** Sends the one-use link to the student's private page, on the first channel they allow. */
export function usePrivateLink(record: StudentRecord) {
  const { api, me } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const { busy, error, run } = useDo();
  const { student, permissions, contacts } = record;
  const via = (['whatsapp', 'sms', 'email'] as const).find((c) => me.channels[c].transport !== 'unavailable' && permissions[c]?.allowed && (c === 'email' ? contacts.email : contacts.phone)) ?? null;
  const send = () => void run(async () => {
    await api.post(`/students/${student.id}/messages`, { clientId: newClientId(), channel: via, body: '', template: 'open_link', sendAt: null });
    void refresh(queries, ['student', student.id]);
    toast(`Private link sent ${channelVia(via!)}. It works once, for 30 minutes.`);
  });
  return { via, send, busy, error };
}
