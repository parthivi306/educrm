import { COURSES, type Channel, type CourseId } from '../shared/domain.ts';

export const courseName = (id: string) => COURSES[id as CourseId]?.label ?? id;
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** Channel names in the middle of a sentence: "stopped web chat", "write on WhatsApp". */
export const channelWord = (c: Channel): string => ({ chat: 'web chat', whatsapp: 'WhatsApp', sms: 'SMS', email: 'email', call: 'calls', video: 'video', visit: 'visits' })[c];
export const channelVia = (c: Channel): string => ({ chat: 'on web chat', whatsapp: 'on WhatsApp', sms: 'by SMS', email: 'by email', call: 'by phone', video: 'by video', visit: 'in person' })[c];

const SOURCES: Record<string, string> = { website: 'Website', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', walk_in: 'Walk-in', referral: 'Referral', call: 'Phone call', desk: 'Walk-in' };
export const sourceName = (id: string) => SOURCES[id] ?? id.replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** 372 becomes "6 min 12 s". */
export function talkTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return m ? (s ? `${m} min ${s} s` : `${m} min`) : `${s} s`;
}
/** 73 becomes "1:13", for a running call. */
export const runningTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** "a, b and c" */
export const listed = (items: string[], and = 'and') => (items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${and} ${items.at(-1)}`);
