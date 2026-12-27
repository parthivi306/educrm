import { useEffect, useState } from 'react';

/** Two differences from this computer's clock: real server time, and office time. */
const clock = { server: 0, office: 0 };

export const serverNow = () => Date.now() + clock.server;
export const officeNow = () => Date.now() + clock.office;
export const setServerTime = (ms: number) => { clock.server = ms - Date.now(); };
export const setOfficeTime = (ms: number) => { clock.office = ms - Date.now(); };

/** Office time that moves on by itself, so "4 min left" and "overdue" stay true. */
export function useOfficeNow(every = 10_000): number {
  const [now, setNow] = useState(officeNow);
  useEffect(() => {
    const timer = setInterval(() => setNow(officeNow()), every);
    return () => clearInterval(timer);
  }, [every]);
  // A fresh answer from the server may have moved the clock since the last beat.
  return Math.abs(officeNow() - now) > every * 1.5 ? officeNow() : now;
}
