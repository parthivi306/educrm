import type { Considered } from '../../shared/allocation.ts';
import { firstName } from '../../ui/words.ts';
import type { StudentRecord } from '../lib/types.ts';

/** How everybody in the team compared when the student arrived, so "most room" can be checked. */
export function WhyThem({ offer }: { offer: NonNullable<StudentRecord['offer']> }) {
  const chosen = offer.considered.find((c) => c.verdict === 'chosen');
  if (!chosen || offer.considered.length < 2) return null;
  // "Hindi · 6 of 12 places in use · most room"
  const parts = offer.summary.split(' · ');
  const share = (c: Considered) => c.inUse / Math.max(1, c.capacity);
  const line = (c: Considered): string => {
    const places = `${c.inUse} of ${c.capacity} places in use`;
    if (c === chosen) return `${places}, ${parts.at(-1)}`;
    if (c.verdict === 'language') return `doesn't speak ${parts[0]}`;
    if (c.verdict === 'off_shift') return 'not on shift';
    if (c.verdict === 'already_offered') return 'was asked before and did not accept in time';
    if (c.verdict === 'full') return `${places}, so full`;
    return share(c) === share(chosen) ? `${places}, but had a new student more recently` : places;
  };
  return (
    <details className="text-sm">
      <summary className="w-fit text-leaf">Why {firstName(chosen.name)}?</summary>
      <ul className="mt-1 space-y-0.5 text-soft">
        {[chosen, ...offer.considered.filter((c) => c !== chosen)].map((c) => <li key={c.id}><span className="font-[560] text-ink">{firstName(c.name)}:</span> {line(c)}</li>)}
      </ul>
    </details>
  );
}
