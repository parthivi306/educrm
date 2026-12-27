import { CheckCircle, LockKey } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useSearch } from 'wouter';
import { normaliseIndianMobile } from '../shared/contacts.ts';
import { CONSENT, COURSES, LANGUAGES, type CourseId, type Language } from '../shared/domain.ts';
import { ApiError, Bones, Button, Field, Notice, Tick, cx, useDo } from '../ui/kit.tsx';
import { StudentApi } from './api.ts';
import { Page } from './Page.tsx';
import { speak, type Word } from './words.ts';

interface Form { demo: boolean; universities: Array<{ id: string; name: string; city: string }> }
/** Made-up people for test pages. Numbers that start with 5 are nobody's mobile in India. */
const SAMPLES: Array<[string, string, CourseId]> = [['Ritika Bansal', 'रितिका बंसल', 'mba'], ['Omkar Desai', 'ओंकार देसाई', 'mca'], ['Harleen Gill', 'हरलीन गिल', 'mcom'], ['Aditya Rane', 'आदित्य राणे', 'mba'], ['Sneha Pillai', 'स्नेहा पिल्लै', 'ma']];
type Problem = Partial<Record<'name' | 'mobile' | 'course' | 'who' | 'consent', Word>>;

/** One form for the website, the desk code and the desk tablet. Two minutes, one hand. */
export function Enquiry({ workspace, desk }: { workspace: string; desk: boolean }) {
  const [, go] = useLocation();
  const query = new URLSearchParams(useSearch());
  const tablet = desk && query.has('tablet');
  const api = useMemo(() => new StudentApi(workspace), [workspace]);
  const [form, setForm] = useState<Form | null>(null);
  const [gone, setGone] = useState<ApiError | null>(null);
  const [page, setPage] = useState<Language>(navigator.language.startsWith('hi') ? 'hi' : 'en');
  const t = speak(page);
  const blank = { name: '', mobile: '', course: '' as CourseId | '', university: '', language: page, ledBy: '' as 'self' | 'guardian' | '', consent: false, website: '' };
  const [v, setV] = useState(blank);
  const [problem, setProblem] = useState<Problem>({});
  const [submissionId, setSubmissionId] = useState(() => crypto.randomUUID());
  const [thanks, setThanks] = useState(false);
  const { busy, error, run, clear } = useDo();
  const top = useRef<HTMLFormElement>(null);

  useEffect(() => { api.get<Form>('/form').then(setForm).catch((e: ApiError) => setGone(e)); }, [api]);
  // On a desk tablet the next visitor must never see the last one's details: not after sending them, and not after walking away from them.
  const leftOpen = tablet && !!(v.name || v.mobile);
  useEffect(() => {
    if (!thanks && !leftOpen) return;
    const timer = setTimeout(again, thanks ? 12_000 : 120_000);
    return () => clearTimeout(timer);
  }, [thanks, leftOpen, v]);
  const set = (patch: Partial<typeof v>) => { setV({ ...v, ...patch }); setProblem({}); };
  function again() { setV({ ...blank, language: page }); setSubmissionId(crypto.randomUUID()); setThanks(false); setProblem({}); clear(); }

  // The consent box stays empty. Agreeing is for the person, even on a test page.
  const fill = () => {
    const [en, hi, course] = SAMPLES[Math.floor(Math.random() * SAMPLES.length)]!;
    set({ name: page === 'hi' ? hi : en, mobile: `5${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`, course, ledBy: 'self' });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Problem = {
      ...(v.name.trim().length < 2 && { name: 'needName' }), ...(!normaliseIndianMobile(v.mobile, form?.demo) && { mobile: 'needMobile' }), ...(!v.course && { course: 'needCourse' }),
      ...(!v.ledBy && { who: 'needWho' }), ...(!v.consent && { consent: 'needConsent' }),
    } as Problem;
    setProblem(found);
    const first = (['name', 'mobile', 'course', 'who', 'consent'] as const).find((k) => found[k]);
    if (first) return top.current?.querySelector<HTMLElement>(`[data-field="${first}"] :is(input,select)`)?.focus();
    void run(async () => {
      const out = await api.post<{ gid: string | null }>('/enquiries', {
        submissionId, name: v.name, mobile: v.mobile, course: v.course, university: v.university || null, language: v.language, ledBy: v.ledBy, consent: v.consent, website: v.website, kiosk: tablet,
        source: desk ? 'walk_in' : /^[a-z0-9_-]{1,30}$/.test(query.get('from') ?? '') ? query.get('from') : 'website', campaign: /^[\w .-]{1,60}$/.test(query.get('campaign') ?? '') ? query.get('campaign') : null,
      });
      if (out.gid) go(`/c/${workspace}/${out.gid}`, { replace: true });
      else setThanks(true);
    });
  };

  if (gone) return <Page language={page}><Notice tone="stop" title={t('ended')}>{gone.message}</Notice></Page>;
  if (!form) return <Page language={page}><Bones rows={5} className="px-0" /></Page>;
  if (thanks) return <Page language={page}><div className="flex flex-col items-center gap-4 py-20 text-center"><CheckCircle size={56} weight="fill" className="text-leaf" aria-hidden /><h1 className="text-xl">{t('thanksDesk')}</h1><Button size="lg" onClick={again}>{t('nextVisitor')}</Button></div></Page>;

  const courses = (level: string) => (Object.keys(COURSES) as CourseId[]).filter((c) => COURSES[c].level === level).map((c) => <option key={c} value={c}>{COURSES[c].label}</option>);
  return (
    <Page language={page} onLanguage={(l) => { setPage(l); set({ language: l }); }} demo={form.demo}>
      <h1 className="text-2xl font-[620]">{t('title')}</h1>
      <p className="mt-2 text-soft">{t(desk ? 'introDesk' : 'intro')}</p>
      {form.demo && <div className="mt-4 flex items-center gap-3 rounded-md bg-due-tint px-3 py-2 text-sm text-due"><span className="flex-1">{t('sample')}</span><Button size="sm" className="min-h-10" onClick={fill}>{t('fill')}</Button></div>}
      <form ref={top} noValidate onSubmit={submit} className="mt-6 space-y-5">
        <div data-field="name"><Field label={t('name')} error={problem.name && t(problem.name)}>{(id, by) => <input id={id} aria-describedby={by} aria-invalid={!!problem.name || undefined} className="field min-h-12" autoComplete={tablet ? 'off' : 'name'} maxLength={80} value={v.name} onChange={(e) => set({ name: e.target.value })} />}</Field></div>
        <div data-field="mobile"><Field label={t('mobile')} error={problem.mobile && t(problem.mobile)} hint={<span className="flex items-start gap-1.5"><LockKey size={15} className="mt-0.5 shrink-0 text-leaf" aria-hidden /> {t('mobileHint')}</span>}>{(id, by) => <input id={id} aria-describedby={by} aria-invalid={!!problem.mobile || undefined} className="field min-h-12" type="tel" inputMode="tel" autoComplete={tablet ? 'off' : 'tel-national'} maxLength={16} value={v.mobile} onChange={(e) => set({ mobile: e.target.value })} />}</Field></div>
        <div data-field="course"><Field label={t('course')} error={problem.course && t(problem.course)}>{(id, by) => <select id={id} aria-describedby={by} aria-invalid={!!problem.course || undefined} className="field min-h-12" value={v.course} onChange={(e) => set({ course: e.target.value as CourseId })}><option value="" disabled>{t('chooseCourse')}</option><optgroup label={t('after12')}>{courses('After 12th')}</optgroup><optgroup label={t('afterGrad')}>{courses('After graduation')}</optgroup><option value="unsure">{t('unsure')}</option></select>}</Field></div>
        <Field label={<>{t('university')} <span className="font-normal text-soft">({t('optional')})</span></>}>{(id) => <select id={id} className="field min-h-12" value={v.university} onChange={(e) => set({ university: e.target.value })}><option value="">{t('helpDecide')}</option>{form.universities.map((u) => <option key={u.id} value={u.name}>{u.name}, {u.city}</option>)}</select>}</Field>
        <Pick label={t('speak')} value={v.language} onChange={(language) => set({ language: language as Language })} options={[['hi', 'हिंदी'], ['en', LANGUAGES.en]]} />
        <div data-field="who"><Pick label={t('who')} value={v.ledBy} onChange={(ledBy) => set({ ledBy: ledBy as 'self' | 'guardian' })} options={[['self', t('self')], ['guardian', t('guardian')]]} stacked error={problem.who && t(problem.who)} hint={t('under18')} /></div>
        {/* People never see this field. Only a form-filling robot answers it. */}
        <div className="absolute -left-[9999px]" aria-hidden><label>Website<input tabIndex={-1} autoComplete="off" value={v.website} onChange={(e) => setV({ ...v, website: e.target.value })} /></label></div>
        <div data-field="consent" className={cx('rounded-md border p-3.5', problem.consent ? 'border-stop' : 'border-line bg-white')}>
          <Tick checked={v.consent} invalid={!!problem.consent} onChange={(consent) => set({ consent })}>{CONSENT[page]}</Tick>
          {problem.consent && <p className="mt-1.5 text-sm text-stop">{t(problem.consent)}</p>}
        </div>
        {Object.keys(problem).length > 0 && <p className="text-stop" role="alert">{t('check')}</p>}
        {error && <Notice tone="stop">{error.message || t('offline')}</Notice>}
        <Button type="submit" kind="primary" size="lg" busy={busy} className="w-full">{busy ? t('sending') : t('send')}</Button>
      </form>
    </Page>
  );
}

function Pick({ label, value, onChange, options, stacked, error, hint }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]>; stacked?: boolean; error?: ReactNode; hint?: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 font-[560]">{label}</legend>
      <div className={cx('grid gap-2', !stacked && 'grid-cols-2')}>
        {options.map(([id, text]) => (
          <label key={id} className={cx('flex min-h-12 cursor-pointer items-center gap-2.5 rounded-md border px-3.5 py-2', value === id ? 'border-leaf bg-leaf-wash' : error ? 'border-stop bg-white' : 'border-edge bg-white')}>
            <input type="radio" name={label} className="size-[18px] accent-leaf" checked={value === id} onChange={() => onChange(id)} /> {text}
          </label>
        ))}
      </div>
      {error ? <p className="mt-1 text-sm text-stop">{error}</p> : hint && <p className="mt-1 text-sm text-soft">{hint}</p>}
    </fieldset>
  );
}
