import { describe, expect, it } from 'vitest';
import { HOUR, MINUTE, addWorkingTime, isOpen, nextOpen, workingTimeBetween } from '../../src/shared/time.ts';

/** Office time, written as people say it. 26 Dec 2026 is a Saturday. */
const ist = (day: number, hour: number, minute = 0) => Date.UTC(2026, 11, day, hour, minute) - 330 * MINUTE;

describe('office hours: Monday to Saturday, 10 am to 6 pm', () => {
  it('opens at ten and is shut at six', () => {
    expect([isOpen(ist(26, 9, 59)), isOpen(ist(26, 10)), isOpen(ist(26, 17, 59)), isOpen(ist(26, 18))]).toEqual([false, true, true, false]);
  });
  it('is shut on Sunday, and the next opening is Monday at ten', () => {
    expect(isOpen(ist(27, 12))).toBe(false);
    expect(nextOpen(ist(26, 18, 30))).toBe(ist(28, 10));
  });
  it('a five-minute target set just before closing ends the next working morning', () => {
    expect(addWorkingTime(ist(26, 17, 58), 5 * MINUTE)).toBe(ist(28, 10, 3));
  });
  it('waiting time does not run at night or on a Sunday', () => {
    expect(workingTimeBetween(ist(26, 17), ist(28, 11))).toBe(2 * HOUR);
    expect(workingTimeBetween(ist(27, 9), ist(27, 20))).toBe(0);
  });
});
