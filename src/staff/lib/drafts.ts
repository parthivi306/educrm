/**
 * Unsent text, kept in memory only. It survives moving between students and a
 * dropped connection, and disappears with the tab. Nothing is written to disk.
 */
export interface Draft {
  text: string;
  /** Stays the same across retries, so a message can't be sent twice. */
  clientId: string;
}
const drafts = new Map<string, Draft>();
export const readDraft = (key: string): Draft => drafts.get(key) ?? { text: '', clientId: crypto.randomUUID() };
export function keepDraft(key: string, draft: Draft): void {
  if (draft.text) drafts.set(key, draft);
  else drafts.delete(key);
}
export const clearDrafts = () => drafts.clear();
