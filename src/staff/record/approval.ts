import { DAY } from '../../shared/time.ts';
import { plural } from '../../ui/words.ts';

/** A university can lose its approval between two sessions, so a check goes stale. */
const STALE_DAYS = 30;

export type Approval = 'listed' | 'old' | 'not_checked' | 'not_listed';
export function approvalOf(p: { recognition: 'listed' | 'not_checked' | 'not_listed'; checkedAt: number | null }, now: number): Approval {
  if (p.recognition !== 'listed') return p.recognition;
  return p.checkedAt !== null && now - p.checkedAt <= STALE_DAYS * DAY ? 'listed' : 'old';
}
export function checkedAgo(at: number, now: number): string {
  const days = Math.max(0, Math.floor((now - at) / DAY));
  return days ? `Checked ${plural(days, 'day')} ago` : 'Checked today';
}
