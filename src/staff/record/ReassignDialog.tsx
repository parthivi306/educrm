import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { LANGUAGES, type Language } from '../../shared/domain.ts';
import { Bones, Button, Dialog, Field, Notice, Tag, cx, useDo, useToast } from '../../ui/kit.tsx';
import { firstName, plural } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { TeamPerson, TeamView } from '../lib/types.ts';
import { contactWarning } from './dialogs.tsx';

export interface Movable { id: string; name: string; language: Language; version: number; ownerId: string | null }

/** Who can take this student, best fit first, with the reason someone can't. */
export function ReassignDialog({ student, onClose }: { student: Movable; onClose: () => void }) {
  const { api, me } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const { data } = useQuery({ queryKey: ['team'], queryFn: () => api.get<TeamView>('/team') });
  const [to, setTo] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const { busy, error, run } = useDo();
  const name = firstName(student.name);
  const problem = (p: TeamPerson): string | null => (p.id === student.ownerId ? 'Has this student now' : !p.onShift || p.awayUntil ? 'Not on shift' : p.inUse >= p.capacity ? 'No places left' : null);
  const people = [...(data?.people ?? [])].sort((a, b) => Number(!!problem(a)) - Number(!!problem(b)) || Number(b.languages.includes(student.language)) - Number(a.languages.includes(student.language)) || a.inUse / a.capacity - b.inUse / b.capacity);
  const refresh = () => { for (const key of [['team'], ['student', student.id], ['students']]) void queries.invalidateQueries({ queryKey: key }); };
  const move = () => void run(() => api.post(`/students/${student.id}/reassign`, { to, note, version: student.version })).then((ok) => { refresh(); if (ok) { toast(`${name} moved to ${people.find((p) => p.id === to)?.name}`); onClose(); } });
  const take = () => void run(() => api.post(`/students/${student.id}/takeover`, { version: student.version })).then((ok) => { refresh(); if (ok) { toast(`${name} is with you now`); onClose(); } });
  return (
    <Dialog title={`Who should help ${name}?`} onClose={onClose}
      footer={<>{student.ownerId !== me.id && <Button className="mr-auto" busy={busy} onClick={take}>Take over myself</Button>}<Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!to || !note.trim() || !!contactWarning(note)} onClick={move}>Move {name}</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      {!data ? <Bones rows={3} className="p-0" /> : (
        <fieldset className="space-y-1.5">
          <legend className="sr-only">Counsellor</legend>
          {people.map((p) => {
            const why = problem(p);
            const speaks = p.languages.includes(student.language);
            return (
              <label key={p.id} className={cx('flex min-h-12 items-center gap-3 rounded-md border px-3 py-2', why ? 'border-line bg-well text-faint' : 'cursor-pointer bg-white hover:border-leaf', to === p.id ? 'border-leaf bg-leaf-wash' : 'border-edge')}>
                <input type="radio" name="to" className="size-4 accent-leaf" disabled={!!why} checked={to === p.id} onChange={() => setTo(p.id)} />
                <span className="flex-1"><b>{p.name}</b><span className="block text-sm text-soft">{why ?? `${plural(p.capacity - p.inUse, 'free place')}. Speaks ${p.languages.map((l) => LANGUAGES[l]).join(' and ')}`}</span></span>
                {!why && !speaks && <Tag tone="due">No {LANGUAGES[student.language]}</Tag>}
              </label>
            );
          })}
        </fieldset>
      )}
      <Field label="What should they know?" hint={`Goes on ${name}'s timeline, so ${name} never has to explain again.`} error={contactWarning(note)}>
        {(id, by) => <textarea id={id} aria-describedby={by} rows={3} maxLength={300} className="field" value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
      <p className="text-sm text-soft">The previous counsellor loses access at once. Scheduled messages wait for the new one to review.</p>
    </Dialog>
  );
}
