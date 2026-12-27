import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { COURSES, type CourseId } from '../../shared/domain.ts';
import { Bones, Button, Dialog, Field, Notice, Tag, Wide, cx, rupees } from '../../ui/kit.tsx';
import { firstName, plural } from '../../ui/words.ts';
import { newClientId } from '../lib/api.ts';
import { useSession } from '../lib/session.tsx';
import type { Programme, StudentRecord } from '../lib/types.ts';
import { approvalOf, checkedAgo } from './approval.ts';
import { useChange } from './dialogs.tsx';

/** Up to three programmes side by side, with how fresh each record is. */
export function ProgrammesDialog({ record, onClose }: { record: StudentRecord; onClose: () => void }) {
  const { api, me } = useSession();
  const name = firstName(record.student.name);
  const [course, setCourse] = useState<string>(record.student.course === 'unsure' ? 'mba' : record.student.course);
  const [chosen, setChosen] = useState<string[]>([]);
  const [clientId] = useState(newClientId);
  const { data, error: loadError } = useQuery({ queryKey: ['programmes', course], queryFn: () => api.get<{ now: number; programmes: Programme[] }>(`/programmes?course=${course}`), staleTime: 300_000 });
  const { busy, error, change } = useChange(record.student.id);
  const has = new Set(record.applications.map((a) => a.programmeId));
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id].slice(-3));
  return (
    <Dialog wide title="Compare programmes" onClose={onClose}
      footer={
        <>
          <span className="mr-auto text-sm text-soft">{chosen.length ? `${plural(chosen.length, 'programme')} chosen, up to 3` : `Tick the ones that suit ${name}`}</span>
          <Button busy={busy} disabled={!chosen.some((c) => !has.has(c))} onClick={() => void (async () => {
            for (const id of chosen.filter((c) => !has.has(c))) if (!(await change('/applications', { programmeId: id }))) return;
            onClose();
          })()}>Add to applications</Button>
          <Button kind="primary" busy={busy} disabled={!chosen.length} onClick={() => void change('/programmes', { clientId, programmes: chosen }, `Sent to ${name}'s private page`).then((ok) => ok && onClose())}>Send to {name}</Button>
        </>
      }>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <Field label="Course" className="max-w-56">{(id) => <select id={id} className="field" value={course} onChange={(e) => { setCourse(e.target.value); setChosen([]); }}>{(Object.keys(COURSES) as CourseId[]).filter((c) => c !== 'unsure').map((c) => <option key={c} value={c}>{COURSES[c].label}</option>)}</select>}</Field>
      {loadError ? <Notice tone="stop">{loadError.message}</Notice> : !data ? <Bones rows={3} className="p-0" /> : (
        <Wide label="Programmes to compare">
          <table className="w-full min-w-[680px] border-collapse">
            <thead>
              <tr className="border-b border-edge text-left text-sm text-soft">
                <th className="w-9 py-2"><span className="sr-only">Choose</span></th><th className="py-2 pr-3 font-normal">University</th><th className="py-2 pr-4 text-right font-normal">Fee</th><th className="py-2 pr-3 font-normal">Exams</th><th className="py-2 pr-3 font-normal">Session</th><th className="py-2 font-normal">Approval record</th>
              </tr>
            </thead>
            <tbody>
              {data.programmes.map((p) => {
                const on = chosen.includes(p.id);
                const state = approvalOf({ recognition: p.recognition, checkedAt: p.checked_at }, data.now);
                return (
                  <tr key={p.id} className={cx('cursor-pointer border-b border-line align-top transition-colors', on ? 'bg-leaf-wash' : 'hover:bg-paper')} onClick={() => toggle(p.id)}>
                    <td className="py-3 pl-1"><input type="checkbox" className="size-[18px] accent-leaf" checked={on} onChange={() => toggle(p.id)} onClick={(e) => e.stopPropagation()} aria-label={`Choose ${p.university}`} /></td>
                    <td className="py-3 pr-3"><b>{p.university}</b><div className="text-sm text-soft">{p.city}{has.has(p.id) ? ', already on the list' : ''}</div></td>
                    <td className="py-3 pr-4 text-right"><b>{rupees(p.fee)}</b><div className="text-sm text-soft">{p.fee_basis.replace('Full programme, ', '')}</div></td>
                    <td className="py-3 pr-3">{p.exam}</td>
                    <td className="py-3 pr-3">{p.session}</td>
                    <td className="py-3">{(state === 'listed' || state === 'old') && p.checked_at !== null ? <><Tag tone={state === 'old' ? 'due' : 'good'}>{state === 'old' ? 'Check again' : 'Listed'}</Tag><div className="text-sm text-soft">{checkedAgo(p.checked_at, data.now)}</div></> : <><Tag tone="stop">Not checked</Tag><div className="text-sm text-soft">Don't promise approval</div></>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {data.programmes.length === 0 && <p className="py-8 text-center text-soft">No programmes are listed for this course yet.</p>}
          {me.demo && <p className="mt-3 text-sm text-soft">Universities and fees here are made up for testing.</p>}
        </Wide>
      )}
    </Dialog>
  );
}
