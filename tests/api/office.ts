import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { Phone, newWorkspace, stubOf, type Browser } from './client.ts';

/** One office with four people signed in. Each test file gets its own copy. */
type W = Awaited<ReturnType<typeof newWorkspace>>;
export let w: W;
export let priya: Browser;
export let kabir: Browser;
export let neha: Browser;
export let manager: Browser;
export async function office(): Promise<void> {
  w = await newWorkspace();
  priya = await w.office.as().signIn('priya', w.password);
  kabir = await w.office.as().signIn('kabir', w.password);
  neha = await w.office.as().signIn('neha', w.password);
  manager = await w.office.as().signIn('arjun', w.password);
}
export const find = async (p: Browser, name: string) => (await p.get('/today')).body.people.find((x: any) => x.name === name);
export const record = async (p: Browser, id: string) => (await p.get(`/students/${id}`)).body;
export const sql = <T = any>(query: string, ...args: any[]) => runInDurableObject(stubOf(w.id), (_i, s) => s.storage.sql.exec(query, ...args).toArray() as T[]);
/** Moves office time and lets the one alarm do its work. */
export const later = async (minutes: number) => {
  await w.office.send('POST', '/api/demo/clock', { minutes });
  await runDurableObjectAlarm(stubOf(w.id));
};
export const settle = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 40; i++) {
    if (await check()) return;
    await runDurableObjectAlarm(stubOf(w.id));
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('never settled');
};
export const say = (body: string, channel = 'chat', extra = {}) => ({ clientId: crypto.randomUUID(), channel, body, ...extra });
export const hero = async (id: string) => new Phone(w.id).open((await w.office.send('POST', '/api/demo/student', { studentId: id })).body.link);
