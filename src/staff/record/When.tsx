import { useMemo } from 'react';
import { DAY, HOUR, MINUTE, clockTime, dayAndTimeIn, dayName, isOpen, istAt, istParts, istStartOfDay, nextOpen } from '../../shared/time.ts';
import { Button, Field, cx } from '../../ui/kit.tsx';

const two = (n: number) => String(n).padStart(2, '0');
/** The pickers work in office time wherever the person's computer thinks it is. */
const toFields = (ms: number) => {
  const p = istParts(ms);
  return { date: `${p.year}-${two(p.month + 1)}-${two(p.day)}`, time: `${two(p.hour)}:${two(p.minute)}` };
};
const fromFields = (date: string, time: string): number | null => {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  if (!y || !m || !d || h === undefined || min === undefined || Number.isNaN(h) || Number.isNaN(min)) return null;
  return Date.UTC(y, m - 1, d, h, min) - 330 * MINUTE;
};

/** The next few sensible times, so most follow-ups take one click. */
export function quickTimes(now: number): number[] {
  const list: number[] = [];
  const soon = Math.ceil((now + HOUR) / (15 * MINUTE)) * 15 * MINUTE;
  if (isOpen(soon)) list.push(soon);
  const fivePm = istAt(now, 0, 17 * 60);
  if (fivePm > now + 90 * MINUTE && isOpen(fivePm)) list.push(fivePm);
  let day = nextOpen(istStartOfDay(now) + DAY);
  list.push(istAt(day, 0, 11 * 60), istAt(day, 0, 17 * 60));
  day = nextOpen(istStartOfDay(day) + DAY);
  list.push(istAt(day, 0, 11 * 60));
  return list.slice(0, 4);
}

export function When({ label, value, onChange, now, error }: { label: string; value: number | null; onChange: (ms: number | null) => void; now: number; error?: string | null }) {
  const quick = useMemo(() => quickTimes(now), [Math.floor(now / (5 * MINUTE))]);
  const fields = value ? toFields(value) : { date: '', time: '' };
  const shut = value !== null && value > now && !isOpen(value);
  return (
    <fieldset className="space-y-2">
      <legend className="font-[560]">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {quick.map((t) => (
          <button key={t} type="button" aria-pressed={value === t} onClick={() => onChange(t)} className={cx('min-h-9 rounded-md border px-2.5 text-sm transition-colors', value === t ? 'border-leaf bg-leaf-tint text-leaf-dark' : 'border-edge bg-white hover:border-leaf')}>
            {dayName(t, now)}, {clockTime(t)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label={<span className="text-sm font-normal text-soft">Date</span>}>
          {(id) => <input id={id} type="date" className="field" value={fields.date} min={toFields(now).date} onChange={(e) => onChange(e.target.value ? fromFields(e.target.value, fields.time || '11:00') : null)} />}
        </Field>
        <Field label={<span className="text-sm font-normal text-soft">Time (IST)</span>}>
          {(id) => <input id={id} type="time" className="field" value={fields.time} step={300} onChange={(e) => onChange(e.target.value ? fromFields(fields.date || toFields(now).date, e.target.value) : null)} />}
        </Field>
      </div>
      {error && <p className="text-sm text-stop" role="alert">{error}</p>}
      {shut && (
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-due">
          The office is shut then. It opens {dayAndTimeIn(nextOpen(value), now)}.
          <Button size="sm" kind="quiet" onClick={() => onChange(nextOpen(value))}>Use that time</Button>
        </p>
      )}
    </fieldset>
  );
}
