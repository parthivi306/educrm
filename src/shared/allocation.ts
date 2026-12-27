/**
 * Who gets a new student. Fixed rules rather than a model, so the answer can
 * always be explained and two identical situations are treated the same way.
 *
 * 1. Keep people who are on shift, speak the language and have room.
 * 2. Prefer the smallest share of places in use, counting offers not yet accepted.
 * 3. Break a tie by who has waited longest for a student, then by id.
 */
import { LANGUAGES, type Language } from './domain.ts';

export interface Candidate {
  id: string;
  name: string;
  languages: Language[];
  capacity: number;
  /** Open students plus offers still waiting for an answer. */
  inUse: number;
  onShift: boolean;
  lastAssignedAt: number;
}

export interface Considered {
  id: string;
  name: string;
  inUse: number;
  capacity: number;
  verdict: 'chosen' | 'busier' | 'full' | 'language' | 'off_shift' | 'already_offered';
}

export type Choice =
  | { pick: Candidate; summary: string; considered: Considered[] }
  | { pick: null; summary: string; considered: Considered[] };

export function chooseCounsellor(candidates: Candidate[], language: Language, alreadyOffered: ReadonlySet<string> = new Set()): Choice {
  const verdicts = new Map<string, Considered['verdict']>();
  const eligible = candidates.filter((c) => {
    const verdict = alreadyOffered.has(c.id)
      ? 'already_offered'
      : !c.onShift
        ? 'off_shift'
        : !c.languages.includes(language)
          ? 'language'
          : c.inUse >= c.capacity
            ? 'full'
            : null;
    if (verdict) verdicts.set(c.id, verdict);
    return !verdict;
  });
  const share = (c: Candidate) => c.inUse / Math.max(1, c.capacity);
  eligible.sort((a, b) => share(a) - share(b) || a.lastAssignedAt - b.lastAssignedAt || (a.id < b.id ? -1 : 1));
  const [first, second] = eligible;
  const considered = candidates.map((c) => ({ id: c.id, name: c.name, inUse: c.inUse, capacity: c.capacity, verdict: c === first ? ('chosen' as const) : (verdicts.get(c.id) ?? ('busier' as const)) }));

  if (first) {
    const why = !second ? 'only one available now' : share(first) < share(second) ? 'most room' : 'next in rotation';
    return { pick: first, summary: `${LANGUAGES[language]} · ${first.inUse} of ${first.capacity} places in use · ${why}`, considered };
  }
  const reasons = [...verdicts.values()];
  const speaks = candidates.filter((c) => c.languages.includes(language));
  const summary = !speaks.length
    ? `Nobody in this team speaks ${LANGUAGES[language]}`
    : reasons.includes('already_offered')
      ? 'Offered, but not accepted in time'
      : speaks.every((c) => !c.onShift)
        ? `No ${LANGUAGES[language]} speaker is on shift`
        : `Every ${LANGUAGES[language]} speaker on shift is full`;
  return { pick: null, summary, considered };
}
