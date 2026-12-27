import type { CourseId, Language } from './domain.ts';

/** First guesses from somebody's own words, so the right person can answer. A counsellor can change both. */
const HINDI =
  /[\u0900-\u097f]|\b(hai|hain|hoon|kya|kaise|kaisa|kit(?:na|ne|ni)|chahiye|chaiye|karn[aei]|krna|mujhe|mera|meri|aap|aapka|nahi|nahin|batao|bataiye|bata ?do|namaste|kaun|accha|theek|liye|baad|sakta|sakti|hoga|padhai|kripya|dhanyavaad)\b/i;
export const guessLanguage = (text: string): Language => (HINDI.test(text) ? 'hi' : 'en');

/** "MA" and "BA" only count in capitals, because "ma" is also somebody's mother. */
const NAMED: Array<[CourseId, RegExp]> = [
  ['mba', /\bm\.?b\.?a\b/i],
  ['mca', /\bm\.?c\.?a\b/i],
  ['mcom', /\bm\.?\s?com\b/i],
  ['ma', /\bM\.?A\b/],
  ['bba', /\bb\.?b\.?a\b/i],
  ['bca', /\bb\.?c\.?a\b/i],
  ['bcom', /\bb\.?\s?com\b/i],
  ['ba', /\bB\.?A\b/],
];
/** One course named means that course. None or several stays "Not sure yet". */
export function guessCourse(text: string): CourseId {
  const found = NAMED.filter(([, pattern]) => pattern.test(text));
  return found.length === 1 ? found[0]![0] : 'unsure';
}

/** Profile names are chosen freely. Keep letters, drop decoration, and refuse anything that isn't a name. */
export function readName(raw: string | null | undefined): string | null {
  // Emoji carry invisible characters that would otherwise survive as letters' marks.
  const name = (raw ?? '').replace(/[\u200b-\u200d\ufe00-\ufe0f]/g, '').replace(/[^\p{L}\p{M} .'’-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return (name.match(/\p{L}/gu)?.length ?? 0) >= 2 ? name : null;
}
