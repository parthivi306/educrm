/**
 * Office time. Everything is stored in UTC milliseconds and shown in IST.
 * India has one offset and no daylight saving, so a fixed shift is exact.
 */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const IST_SHIFT = 330 * MINUTE;

export interface OfficeHours {
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
  openMinute: number;
  closeMinute: number;
}

/** TAWG's published hours: Monday to Saturday, 10 am to 6 pm. */
export const OFFICE_HOURS: OfficeHours = { days: [1, 2, 3, 4, 5, 6], openMinute: 600, closeMinute: 1080 };

export interface IstParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

export function istParts(ms: number): IstParts {
  const d = new Date(ms + IST_SHIFT);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

export function istStartOfDay(ms: number): number {
  return Math.floor((ms + IST_SHIFT) / DAY) * DAY - IST_SHIFT;
}

/** The given minute of the IST day that contains `ms`, moved by whole days. */
export function istAt(ms: number, dayOffset: number, minuteOfDay: number): number {
  return istStartOfDay(ms) + dayOffset * DAY + minuteOfDay * MINUTE;
}

export function minuteOfDay(ms: number): number {
  const p = istParts(ms);
  return p.hour * 60 + p.minute;
}

export function isOpen(ms: number, hours: OfficeHours = OFFICE_HOURS): boolean {
  const p = istParts(ms);
  const m = p.hour * 60 + p.minute;
  return hours.days.includes(p.weekday) && m >= hours.openMinute && m < hours.closeMinute;
}

/** `ms` itself while the office is open, otherwise the next opening. */
export function nextOpen(ms: number, hours: OfficeHours = OFFICE_HOURS): number {
  if (isOpen(ms, hours)) return ms;
  for (let i = 0; i <= 8; i++) {
    const open = istAt(ms, i, hours.openMinute);
    if (open >= ms && hours.days.includes(istParts(open).weekday)) return open;
  }
  return ms;
}

/** Adds working time only, so a five-minute target set at 5:58 pm ends at 10:03 am. */
export function addWorkingTime(ms: number, amount: number, hours: OfficeHours = OFFICE_HOURS): number {
  let at = nextOpen(ms, hours);
  let left = amount;
  for (let guard = 0; guard < 400; guard++) {
    const close = istAt(at, 0, hours.closeMinute);
    if (at + left <= close) return at + left;
    left -= close - at;
    at = nextOpen(close, hours);
  }
  return at + left;
}

/** Working time between two moments. Used for first-response figures. */
export function workingTimeBetween(from: number, to: number, hours: OfficeHours = OFFICE_HOURS): number {
  if (to <= from) return 0;
  let total = 0;
  let at = nextOpen(from, hours);
  for (let guard = 0; guard < 800 && at < to; guard++) {
    const close = istAt(at, 0, hours.closeMinute);
    total += Math.min(close, to) - at;
    at = nextOpen(close, hours);
  }
  return total;
}

const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

export const clockTime = (ms: number) => timeFmt.format(ms).toLowerCase().replace(/\u202f/g, ' ');
export const shortDay = (ms: number) => dayFmt.format(ms).replace(',', '');
export const fullDate = (ms: number) => dateFmt.format(ms);

export function dayName(ms: number, now: number): string {
  const diff = Math.round((istStartOfDay(ms) - istStartOfDay(now)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return shortDay(ms);
}

export const dayAndTime = (ms: number, now: number) => `${dayName(ms, now)}, ${clockTime(ms)}`;
/** The same inside a sentence: "due tomorrow, 5:00 pm". */
export const dayAndTimeIn = (ms: number, now: number) => dayAndTime(ms, now).replace(/^(Today|Tomorrow|Yesterday)/, (word) => word.toLowerCase());

export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / MINUTE));
  if (minutes < 1) return 'under a minute';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? '1 day' : `${d} days`;
}
