import { expect, it } from 'vitest';
import { newWorkspace } from './client.ts';

it('opens a workspace and signs Priya in', async () => {
  const w = await newWorkspace();
  const priya = await w.office.as().signIn('priya', w.password);
  const today = await priya.get('/today');
  expect(today.status, today.text.slice(0, 400)).toBe(200);
  console.log(JSON.stringify(today.body.people.map((p: any) => [p.name, p.bucket, p.stage])));
  const aarav = await priya.get(`/students/${today.body.people.find((p: any) => p.name.startsWith('Aarav')).id}`);
  expect(aarav.status, aarav.text.slice(0, 400)).toBe(200);
  console.log(JSON.stringify({ ...aarav.body, timeline: aarav.body.timeline.length }).slice(0, 1500));
});
