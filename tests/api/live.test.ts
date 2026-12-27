import { SELF } from 'cloudflare:test';
import { beforeAll, expect, it } from 'vitest';
import { Browser, STAFF } from './client.ts';
import { find, kabir, manager, neha, office, priya, say, w } from './office.ts';

/** One open screen, and everything the server says on its live line. */
async function open(ticket: string) {
  const { status, webSocket } = await SELF.fetch(`${STAFF}/api/staff/live?w=${w.id}&t=${ticket}`, { headers: { upgrade: 'websocket', origin: STAFF } });
  const line = { status, said: [] as string[], closed: 0, topics: () => line.said.flatMap((s) => (JSON.parse(s) as { topics?: string[] }).topics ?? []), close: () => webSocket?.close(1000) };
  webSocket?.accept();
  webSocket?.addEventListener('message', (e) => { line.said.push(String(e.data)); });
  webSocket?.addEventListener('close', (e) => { line.closed = e.code; });
  return line;
}
const ticket = async (who: Browser): Promise<string> => (await who.post('/live')).body.ticket;
const moment = () => new Promise((r) => setTimeout(r, 80));

let aarav: string;
let rahul: Browser;
beforeAll(async () => {
  await office();
  rahul = await w.office.as().signIn('rahul', w.password);
  aarav = (await find(priya, 'Aarav Sharma')).id;
});

it('tells a new line what changed after its page was read', async () => {
  const pass = await ticket(rahul);
  await new Browser(w.id).register();
  const line = await open(pass);
  await moment();
  expect(line.topics()).toContain('devices');
  line.close();
});

it('tells each screen only about work it may see, and never what was written', async () => {
  const lines = { priya: await open(await ticket(priya)), kabir: await open(await ticket(kabir)), neha: await open(await ticket(neha)), manager: await open(await ticket(manager)), rahul: await open(await ticket(rahul)) };
  await moment();
  for (const line of Object.values(lines)) line.said.length = 0;
  expect((await priya.post(`/students/${aarav}/messages`, say('Your papers are ready'))).status).toBe(200);
  await moment();
  expect(lines.priya.topics()).toContain(`student:${aarav}`);
  expect(lines.neha.topics()).toContain(`student:${aarav}`);
  for (const other of [lines.kabir, lines.manager, lines.rahul]) expect(other.topics().filter((t) => t.startsWith('student:'))).toEqual([]);
  expect(lines.kabir.said).toEqual([]);
  expect(Object.values(lines).flatMap((l) => l.said).join()).not.toMatch(/Aarav|papers|\d{10}/);
  for (const line of Object.values(lines)) line.close();
});

it('tells the manager and the lead of that team when somebody waits for a yes, and nobody else who it is', async () => {
  const tara = await w.office.as().signIn('vikram', w.password);
  const lines = { manager: await open(await ticket(manager)), neha: await open(await ticket(neha)), vikram: await open(await ticket(tara)), priya: await open(await ticket(priya)) };
  await moment();
  for (const line of Object.values(lines)) line.said.length = 0;
  expect((await rahul.post('/people', { name: 'Omkar Deshpande', login: 'omkar', role: 'counsellor', teamId: 'pg', languages: ['hi'], capacity: 5, devices: [] })).body.waiting).toBe(true);
  await moment();
  expect(lines.manager.topics()).toContain('people:pg');
  expect(lines.neha.topics()).toContain('people:pg');
  for (const other of [lines.vikram, lines.priya]) expect(other.said).toEqual([]);
  expect(Object.values(lines).flatMap((l) => l.said).join()).not.toMatch(/omkar/i);
  for (const line of Object.values(lines)) line.close();
});

it('opens once per ticket, and not for a session that has ended', async () => {
  const pass = await ticket(kabir);
  const first = await open(pass);
  expect(first.status).toBe(101);
  expect((await open(pass)).status).toBe(401);
  expect((await open('made-up')).status).toBe(401);

  const late = await ticket(kabir);
  await kabir.post('/signout');
  await moment();
  expect(first.said.map((s) => JSON.parse(s).type)).toContain('ended');
  expect(first.closed).toBe(4403);
  expect((await open(late)).status).toBe(401);
});
