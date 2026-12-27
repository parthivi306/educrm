import { StaffApi, type Access } from './api.ts';
import { browserLabel, identityFor, publicKey, rememberDevice, type Seat } from './identity.ts';

/**
 * In an office, IT sits at another computer than everybody else. A test workspace is played in one browser,
 * so the browser that opened it holds two keys, and the server sees two computers. Only the first is IT's.
 */
const OPENER = 'opener:';
export const keepOpener = (workspace: string, opener: string): void => localStorage.setItem(OPENER + workspace, opener);
export const openerOf = (workspace: string): string | null => localStorage.getItem(OPENER + workspace);

/** The sessions that belong to IT's own computer. Every other one uses the key everybody shares. */
const TABS = 'it-tabs';
const tabs = () => (localStorage.getItem(TABS) ?? '').split(' ').filter(Boolean);
export const seatOf = (sid: string): Seat => (tabs().includes(sid) ? 'it' : 'office');
export const rememberSeat = (sid: string, seat: Seat): void => { if (seat === 'it') localStorage.setItem(TABS, [...tabs().slice(-19), sid].join(' ')); };

export const doorOf = (workspace: string, seat: Seat): string => `/w/${workspace}${seat === 'it' ? '?at=it' : ''}`;
/** Which of the two computers this address is meant for. */
export function seatAt(workspace: string, search: string): Seat {
  const wish = new URLSearchParams(search);
  return (wish.get('as') === 'rahul' || wish.get('at') === 'it') && openerOf(workspace) ? 'it' : 'office';
}

/** Comes to the door with this seat's key, and asks for access if the office has never seen it. */
export async function arrive(workspace: string, seat: Seat): Promise<{ api: StaffApi; access: Access }> {
  const identity = await identityFor(workspace, seat);
  const api = new StaffApi(workspace, identity);
  let access = identity.device ? await api.open<Access>('/open/browser') : null;
  if (!access?.browser) {
    access = await api.tell<Access>('/open/browser', { jwk: await publicKey(identity), label: browserLabel() });
    await rememberDevice(workspace, identity, access.browser!.id, seat);
    api.identity = { ...identity, device: access.browser!.id };
  }
  if (seat === 'it' && access.browser!.status === 'pending') access = await setUpIt(api);
  return { api, access };
}
/** The first minute of a test workspace. The server accepts it only from the browser that opened the workspace, and only for IT. */
export const setUpIt = (api: StaffApi): Promise<Access> => api.tell<Access>('/demo/setup', { opener: openerOf(api.workspace) ?? '' });

/** IT has just decided about a computer or a connection. A page that waits at the door in this browser looks again at once. */
const WORD = 'educrm-access';
export const tellTheDoor = (): void => { const word = new BroadcastChannel(WORD); word.postMessage('look'); word.close(); };
export function whenDecided(look: () => void): () => void {
  const word = new BroadcastChannel(WORD);
  word.onmessage = look;
  return () => word.close();
}
