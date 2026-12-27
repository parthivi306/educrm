import { PencilSimple, Plus } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { COURSES, DEFAULT_CHECK, type CourseId } from '../../shared/domain.ts';
import { Bones, Button, Choice, Dialog, Empty, Field, IconButton, Notice, Tag, Wide, cx, rupees, useDo, useToast } from '../../ui/kit.tsx';
import { firstName, plural } from '../../ui/words.ts';
import { useSession } from '../lib/session.tsx';
import type { ListedProgramme, ProgrammeList } from '../lib/types.ts';
import { SESSIONS } from '../record/dialogs.tsx';
import { approvalOf, checkedAgo } from '../record/approval.ts';

type University = ProgrammeList['universities'][number];
type Editing = { programme: ListedProgramme | null; university?: University; recheck?: boolean } | null;

/** What counsellors compare with a student. A lead or a manager keeps it right. */
export default function Programmes() {
  const { api } = useSession();
  const queries = useQueryClient();
  const toast = useToast();
  const { data, error, refetch } = useQuery({ queryKey: ['programme-list'], queryFn: () => api.get<ProgrammeList>('/programmes/all') });
  const [editing, setEditing] = useState<Editing>(null);
  const [renaming, setRenaming] = useState<University | null>(null);
  if (error && !data) return <div className="p-8"><Notice tone="stop" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  if (!data) return <Bones rows={7} className="p-8" />;
  const done = (said: string) => { void queries.invalidateQueries({ queryKey: ['programme-list'] }); setEditing(null); setRenaming(null); toast(said); };
  const old = data.programmes.filter((p) => !p.closed && approvalOf(p, data.now) !== 'listed').length;
  const groups = data.universities.map((u) => ({ ...u, programmes: data.programmes.filter((p) => p.universityId === u.id) })).filter((u) => u.programmes.length);
  return (
    <div className="scroll h-full px-5 py-5 sm:px-8">
      <div className="mx-auto max-w-[1080px]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-[62ch]">
            <h1 className="text-xl">{!groups.length ? 'No programmes yet' : old ? `${plural(old, 'programme')} to check` : 'Every approval is up to date'}</h1>
            <p className="text-soft">Counsellors compare and send these. When a fee or an approval changes, each student applying there gets a line on the timeline.</p>
          </div>
          {groups.length > 0 && <Button kind="primary" icon={<Plus size={16} aria-hidden />} onClick={() => setEditing({ programme: null })}>Add a programme</Button>}
        </div>
        {!groups.length ? <Empty title="Start with one programme" action={<Button kind="primary" onClick={() => setEditing({ programme: null })}>Add the first programme</Button>}>Counsellors can compare and send programmes as soon as one is here.</Empty> : (
          <Wide label="Programmes by university" className="mt-2">
            <table className="w-full min-w-[860px] border-collapse">
              <thead className="sr-only"><tr><th>Programme</th><th>Fee</th><th>Exams</th><th>Approval</th><th>Applying now</th><th>Change</th></tr></thead>
              {groups.map((u) => (
                <tbody key={u.id}>
                  <tr className="border-b border-edge"><th colSpan={6} scope="rowgroup" className="pt-6 pb-1 text-left font-normal"><div className="flex items-center gap-2"><span className="text-lg font-[600]">{u.name}</span><span className="text-soft">{u.city}</span><IconButton label={`Rename ${u.name}`} onClick={() => setRenaming(u)}><PencilSimple size={16} aria-hidden /></IconButton></div></th></tr>
                  {u.programmes.map((p) => {
                    const state = approvalOf(p, data.now);
                    return (
                      <tr key={p.id} className={cx('border-b border-line align-top', p.closed && 'text-soft')}>
                        <td className="py-3 pr-4"><b className={cx(p.closed && 'font-normal')}>{p.title}</b>{p.closed && <Tag className="ml-2">Closed</Tag>}<div className="text-sm text-soft">{p.session}</div></td>
                        <td className="w-32 py-3 pr-4"><b className={cx(p.closed && 'font-normal')}>{rupees(p.fee)}</b><div className="text-sm text-soft">{p.instalments === 1 ? 'Paid upfront' : `${p.instalments} instalments`}</div></td>
                        <td className="w-44 py-3 pr-4">{p.exam}</td>
                        <td className="w-48 py-3 pr-4">
                          <Tag tone={state === 'listed' ? 'good' : state === 'old' ? 'due' : 'stop'}>{{ listed: 'Listed', old: 'Check again', not_checked: 'Not checked', not_listed: 'Not on the list' }[state]}</Tag>
                          {p.checkedAt !== null && <div className="text-sm text-soft">{checkedAgo(p.checkedAt, data.now)}{p.checkedBy && ` by ${firstName(p.checkedBy)}`}</div>}
                        </td>
                        <td className="w-24 py-3 pr-4 text-sm text-soft">{p.applying ? `${p.applying} applying` : ''}</td>
                        <td className="w-36 py-2.5 text-right whitespace-nowrap">
                          {!p.closed && state !== 'listed' && <Button size="sm" kind="quiet" onClick={() => setEditing({ programme: p, recheck: true })}>Check</Button>} <Button size="sm" aria-label={`Change ${p.title}, ${u.name}`} onClick={() => setEditing({ programme: p })}>Change</Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </Wide>
        )}
      </div>
      {editing && <ProgrammeDialog list={data} {...editing} onClose={() => setEditing(null)} onDone={done} />}
      {renaming && <RenameDialog university={renaming} onClose={() => setRenaming(null)} onDone={done} />}
    </div>
  );
}

type Approval = 'keep' | 'listed' | 'not_listed';
const whole = (text: string) => Number(text.replace(/[^\d]/g, ''));

function ProgrammeDialog({ list, programme, recheck, onClose, onDone }: { list: ProgrammeList; programme: ListedProgramme | null; recheck?: boolean; onClose: () => void; onDone: (said: string) => void }) {
  const { api } = useSession();
  const [universityId, setUniversityId] = useState(programme?.universityId ?? list.universities[0]?.id ?? 'new');
  const [university, setUniversity] = useState('');
  const [city, setCity] = useState('');
  const [course, setCourse] = useState<CourseId>(programme?.course ?? 'mba');
  const [title, setTitle] = useState<string | null>(programme?.title ?? null);
  const [session, setSession] = useState(programme?.session ?? SESSIONS[0]!);
  const [fee, setFee] = useState(programme ? programme.fee.toLocaleString('en-IN') : '');
  const [instalments, setInstalments] = useState(String(programme?.instalments ?? 1));
  const [exam, setExam] = useState(programme?.exam ?? 'Online, proctored');
  const [approval, setApproval] = useState<Approval>(recheck ? 'listed' : 'keep');
  const [source, setSource] = useState(DEFAULT_CHECK);
  const { busy, error, run } = useDo();
  const field = error && String(error.extra['field'] ?? error.code);
  const placed = field !== null && ['university', 'city', 'title', 'session', 'fee', 'instalments', 'exam'].includes(field);
  const name = title ?? COURSES[course].label;
  const amount = whole(fee);
  const ready = name.trim() && session.trim() && amount > 0 && exam.trim() && (universityId !== 'new' || (university.trim() && city.trim()));
  const send = (path: string, body: unknown, said: (out: { told?: number }) => string) => void run(async () => onDone(said(await api.post<{ told?: number }>(path, body))));
  const save = (e?: FormEvent) => {
    e?.preventDefault();
    if (!ready || busy) return;
    const body = { universityId: universityId === 'new' ? null : universityId, university, city, course, title: name, session, fee: amount, instalments: whole(instalments) || 1, exam, approval, source: approval === 'keep' ? '' : source };
    if (programme) send(`/programmes/${programme.id}`, { ...body, version: programme.version }, ({ told }) => (told ? `Saved. ${plural(told, 'student')} applying there ${told === 1 ? 'has' : 'have'} a line about it` : 'Saved'));
    else send('/programmes', body, () => `${name} is in the list`);
  };
  const last = programme ? approvalOf(programme, list.now) : 'not_checked';
  const kept = last === 'not_checked' ? 'Counsellors are told not to promise anything' : `${last === 'not_listed' ? 'Not on the list' : 'Listed'}. ${checkedAgo(programme!.checkedAt!, list.now)}`;
  return (
    <Dialog title={programme ? `Change ${programme.title}` : 'Add a programme'} onClose={onClose} footer={
      <>
        {programme && !(programme.closed && last === 'not_listed') && <Button kind="quiet" className="mr-auto" busy={busy} onClick={() => send(`/programmes/${programme.id}/open`, { open: programme.closed }, () => (programme.closed ? 'Counsellors can offer it again' : 'Closed to new students'))}>{programme.closed ? 'Offer it again' : 'Close to new students'}</Button>}
        <Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!ready} onClick={() => save()}>{programme ? 'Save' : 'Add to the list'}</Button>
      </>
    }>
      {error && !placed && <Notice tone="stop">{error.message}</Notice>}
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="University" error={universityId !== 'new' && field === 'university' ? error!.message : null}>{(id) => <select id={id} className="field" value={universityId} onChange={(e) => setUniversityId(e.target.value)}>{list.universities.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}<option value="new">Another university</option></select>}</Field>
          <Field label="Course">{(id) => <select id={id} className="field" value={course} onChange={(e) => setCourse(e.target.value as CourseId)}>{(Object.keys(COURSES) as CourseId[]).filter((c) => c !== 'unsure').map((c) => <option key={c} value={c}>{COURSES[c].label}</option>)}</select>}</Field>
          {universityId === 'new' && <Field label="Name of the university" error={field === 'university' ? error!.message : null}>{(id) => <input id={id} className="field" maxLength={80} value={university} onChange={(e) => setUniversity(e.target.value)} />}</Field>}
          {universityId === 'new' && <Field label="City" error={field === 'city' ? error!.message : null}>{(id) => <input id={id} className="field" maxLength={40} value={city} onChange={(e) => setCity(e.target.value)} />}</Field>}
          <Field label="Title" error={field === 'title' ? error!.message : null}>{(id) => <input id={id} className="field" maxLength={80} value={name} onChange={(e) => setTitle(e.target.value)} />}</Field>
          <Field label="Session" error={field === 'session' ? error!.message : null}>{(id) => <><input id={id} className="field" maxLength={40} list="sessions" value={session} onChange={(e) => setSession(e.target.value)} /><datalist id="sessions">{SESSIONS.slice(0, 2).map((s) => <option key={s} value={s} />)}</datalist></>}</Field>
          <Field label="Whole fee, in ₹" error={field === 'fee' ? error!.message : null}>{(id) => <input id={id} className="field" inputMode="numeric" maxLength={10} placeholder="98,000" value={fee} onChange={(e) => setFee(e.target.value)} onBlur={() => amount && setFee(amount.toLocaleString('en-IN'))} />}</Field>
          <Field label="Instalments" error={field === 'instalments' ? error!.message : null}>{(id) => <select id={id} className="field" value={instalments} onChange={(e) => setInstalments(e.target.value)}>{[...new Set([1, 2, 3, 4, 6, 8, 12, 24, programme?.instalments ?? 1])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 1 ? 'Paid upfront' : n}</option>)}</select>}</Field>
        </div>
        <Field label="How are exams held?" error={field === 'exam' ? error!.message : null}>{(id) => <input id={id} className="field" maxLength={80} value={exam} onChange={(e) => setExam(e.target.value)} />}</Field>
        <Choice label="Is it approved to teach online?" value={approval} onChange={setApproval} options={[
          { value: 'keep', label: programme && last !== 'not_checked' ? 'Keep the last check' : 'Nobody has checked yet', note: kept },
          { value: 'listed', label: 'Checked now, and it is listed', note: 'Counsellors and students see today’s date' },
          { value: 'not_listed', label: 'Checked now, and it is not listed', note: programme?.applying ? `Closes it, and tells the counsellors of the ${plural(programme.applying, 'student')} applying` : 'It can’t be offered to anyone' },
        ]} />
        {approval !== 'keep' && <Field label="Where did you check?">{(id) => <input id={id} className="field" maxLength={80} value={source} onChange={(e) => setSource(e.target.value)} />}</Field>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}

function RenameDialog({ university, onClose, onDone }: { university: University; onClose: () => void; onDone: (said: string) => void }) {
  const { api } = useSession();
  const [name, setName] = useState(university.name);
  const [city, setCity] = useState(university.city);
  const { busy, error, run } = useDo();
  const save = () => void run(() => api.post(`/universities/${university.id}`, { name, city })).then((ok) => ok && onDone('Saved'));
  return (
    <Dialog title="Rename a university" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" busy={busy} disabled={!name.trim() || !city.trim()} onClick={save}>Save</Button></>}>
      {error && <Notice tone="stop">{error.message}</Notice>}
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Name">{(id) => <input id={id} className="field" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}</Field>
        <Field label="City">{(id) => <input id={id} className="field" maxLength={40} value={city} onChange={(e) => setCity(e.target.value)} />}</Field>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
