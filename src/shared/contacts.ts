/**
 * Finds phone numbers, email addresses and payment handles inside free text.
 *
 * Staff text that contains one is refused before it is saved. Student text is
 * stored with the value hidden, because students do type their own number.
 *
 * Honest limit: a number spelled out in words, or split across several messages,
 * is not caught. The security note says so.
 */
export interface FoundContact {
  kind: 'phone' | 'email' | 'handle';
  start: number;
  end: number;
  value: string;
}

const DEVANAGARI_ZERO = 0x0966;

/** Same length as the input, so match positions still line up. */
function flatten(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code >= DEVANAGARI_ZERO && code <= DEVANAGARI_ZERO + 9) out += String(code - DEVANAGARI_ZERO);
    else if (code >= 0xff10 && code <= 0xff19) out += String(code - 0xff10);
    else if (code === 0xff20) out += '@';
    else if (code === 0x200b || code === 0x200c || code === 0x200d || code === 0x2060 || code === 0xfeff) out += '\u0001';
    else if (code === 0x00a0 || code === 0x202f || (code >= 0x2000 && code <= 0x200a)) out += ' ';
    else if (code >= 0x2010 && code <= 0x2015) out += '-';
    else out += ch;
  }
  return out;
}

const EMAIL = /[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
/** "name at gmail dot com". Limited to mail providers so "look at tawgedu.in" stays usable. */
const SPELLED_EMAIL =
  /[a-z0-9][a-z0-9._%+-]*\s?(?:@|\(at\)|\[at\]|\sat\s)\s?(?:gmail|googlemail|yahoo|outlook|hotmail|live|rediffmail|icloud|proton(?:mail)?)\s?(?:\.|\(dot\)|\[dot\]|\sdot\s)\s?[a-z]{2,}/gi;
const HANDLE = /[a-z0-9][a-z0-9._-]+@[a-z]{3,}\b/gi;
/** A run of digits, or an amount grouped with commas such as 1,25,000. */
const NUMBER = /\d+(?:,\d{2,3}(?!\d))*/g;
/** What people put between the parts of one phone number. */
const JOINER = /^[\s().\-_/,\u0001]{0,3}$/;
const MOBILE = /^(?:0091|91|0)?[6-9]\d{9}$/;

/**
 * Indian mobiles start 6 to 9. A course code, fee or application number does not fit this shape.
 * Test workspaces also accept a leading 5, because no real phone has one.
 */
export function normaliseIndianMobile(raw: string, sample = false): string | null {
  const digits = flatten(raw).replace(/\D/g, '');
  const match = (sample ? /^(?:0091|91|0)?([5-9]\d{9})$/ : /^(?:0091|91|0)?([6-9]\d{9})$/).exec(digits);
  return match ? `+91${match[1]}` : null;
}

export function normaliseEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(value) && value.length <= 254 ? value : null;
}

function findPhones(flat: string): Array<[number, number]> {
  const parts = [...flat.matchAll(NUMBER)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
  const spans: Array<[number, number]> = [];
  for (let i = 0; i < parts.length; ) {
    let digits = '';
    let best = -1;
    const plus = flat[parts[i]!.start - 1] === '+';
    for (let j = i; j < parts.length && digits.length < 15; j++) {
      const part = parts[j]!;
      if (part.text.includes(',')) break; // a grouped amount is a fee, not part of a number
      if (j > i && !JOINER.test(flat.slice(parts[j - 1]!.end, part.start))) break;
      digits += part.text;
      // "60000-75000" has the shape of a mobile. Round halves mean it is a fee range.
      const feeRange = j > i && parts.slice(i, j + 1).every((p) => p.text.length >= 3 && Number(p.text) % 100 === 0);
      if (!feeRange && (MOBILE.test(digits) || (plus && digits.length >= 10))) best = j;
    }
    if (best >= 0) {
      spans.push([plus ? parts[i]!.start - 1 : parts[i]!.start, parts[best]!.end]);
      i = best + 1;
    } else i++;
  }
  return spans;
}

export function findContacts(text: string): FoundContact[] {
  const flat = flatten(text);
  const found: FoundContact[] = [];
  const add = (kind: FoundContact['kind'], start: number, end: number) => {
    if (!found.some((f) => start < f.end && end > f.start)) found.push({ kind, start, end, value: text.slice(start, end) });
  };
  for (const m of flat.matchAll(EMAIL)) add('email', m.index, m.index + m[0].length);
  for (const m of flat.matchAll(SPELLED_EMAIL)) add('email', m.index, m.index + m[0].length);
  for (const m of flat.matchAll(HANDLE)) add('handle', m.index, m.index + m[0].length);
  for (const [start, end] of findPhones(flat)) add('phone', start, end);
  return found.sort((a, b) => a.start - b.start);
}

export const hasContact = (text: string) => findContacts(text).length > 0;

/** Replaces each value with a plain label and returns what was hidden. */
export function hideContacts(text: string): { text: string; hidden: FoundContact[] } {
  const hidden = findContacts(text);
  let out = '';
  let at = 0;
  for (const f of hidden) {
    out += text.slice(at, f.start) + (f.kind === 'phone' ? '[phone number hidden]' : f.kind === 'email' ? '[email hidden]' : '[payment ID hidden]');
    at = f.end;
  }
  return { text: out + text.slice(at), hidden };
}

export function maskPhone(e164: string): string {
  return `+91 ••••• ••${e164.slice(-3)}`;
}

export function maskEmail(email: string): string {
  const [name = '', domain = ''] = email.split('@');
  const dot = domain.lastIndexOf('.');
  return `${name.slice(0, 1)}•••@•••${dot > -1 ? domain.slice(dot) : ''}`;
}
