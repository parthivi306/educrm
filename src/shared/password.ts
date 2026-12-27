export const MIN_PASSWORD = 12;

/**
 * Says what is wrong with a new password, or null when it may be used. Length is what
 * keeps a password safe, so there are no forced symbols. The page and the server both use this.
 */
export function passwordProblem(password: string, about: { name: string; login: string }): string | null {
  const plain = password.normalize('NFKC');
  if ([...plain].length < MIN_PASSWORD) return `Use ${MIN_PASSWORD} characters or more. A short sentence is easy to remember.`;
  const low = plain.toLowerCase();
  if ([about.login, ...about.name.split(/\s+/)].some((word) => word.length > 2 && low.includes(word.toLowerCase()))) return 'Leave your own name out of it.';
  if (new Set(low).size < 6) return 'Use more different characters.';
  return null;
}
