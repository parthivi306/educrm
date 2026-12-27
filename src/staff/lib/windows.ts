import type { Role } from '../../shared/policy.ts';
import type { StaffApi } from './api.ts';

/** Test workspaces only: one reviewer plays every part, each in a window of its own. Every server check stays the same. */
export const PARTS: Array<{ login: string; name: string; role: Role; label: string }> = [
  { login: 'priya', name: 'Priya Nair', role: 'counsellor', label: 'Counsellor' },
  { login: 'neha', name: 'Neha Kapoor', role: 'lead', label: 'Team lead' },
  { login: 'arjun', name: 'Arjun Rao', role: 'manager', label: 'Manager' },
  { login: 'rahul', name: 'Rahul Verma', role: 'it', label: 'IT approver' },
];

const nameOf = (workspace: string, login: string) => `educrm-${workspace}-${login}`;
/** So that the tab somebody signed in to by hand, or that waits at the door, is found again too. */
export const nameThisTab = (workspace: string, login: string): void => { window.name = nameOf(workspace, login); };

/** The title of a tab whose access has ended. */
export const SIGNED_OUT = 'Signed out · EduCRM';
/** Goes to the tab of this person, and signs in as them if that tab is new or signed out. False when the browser blocked it. */
export function openAs(workspace: string, login: string): boolean {
  const tab = window.open('', nameOf(workspace, login));
  if (!tab) return false;
  let inside = false;
  try {
    inside = tab.location.pathname.startsWith(`/w/${workspace}/`) && tab.document.title !== SIGNED_OUT;
  } catch {
    // It has gone to another site meanwhile.
  }
  if (!inside) tab.location.href = `${location.origin}/w/${workspace}?as=${login}`;
  tab.focus();
  return true;
}

/** Between the list and the details, so the call and the microphone question stay in view. */
function between(): string {
  const [width, height] = [430, Math.min(860, screen.availHeight - 80)];
  return `popup,width=${width},height=${height},left=${Math.max(0, Math.round(screenX + outerWidth - 318 - width - 34))},top=${Math.max(0, Math.round(screenY + outerHeight - height - 34))}`;
}
/** Opens a student's private page in a second window. Returns the link when the browser blocked the window, so that it can be shown. */
export async function openStudentPage(api: StaffApi, studentId: string | null): Promise<string | null> {
  // Before anything is awaited, or the browser no longer counts it as the answer to a click.
  const tab = window.open('about:blank', 'student', between());
  try {
    const { link } = await api.tell<{ link: string }>('/demo/student', { studentId });
    if (!tab) return link;
    tab.opener = null;
    tab.location.replace(link);
    return null;
  } catch (e) {
    tab?.close();
    throw e;
  }
}
