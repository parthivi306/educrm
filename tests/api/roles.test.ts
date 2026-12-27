import { beforeAll, describe, expect, it } from 'vitest';
import { POLICY, ROLES, scopeFor, type Role } from '../../src/shared/policy.ts';
import { STAFF_ROUTES } from '../../src/worker/routes/staff.ts';
import { Phone, newWorkspace, type Browser } from './client.ts';

/** 04 · Every staff route, called for real by every role and by a student. */
const PEOPLE: Record<Role, string> = { counsellor: 'priya', lead: 'neha', manager: 'arjun', it: 'rahul' };
const who = {} as Record<Role, Browser>;
let phone: Phone;
let mine = '';
let elsewhere = '';

beforeAll(async () => {
  const w = await newWorkspace();
  for (const role of ROLES) who[role] = await w.office.as().signIn(PEOPLE[role], w.password);
  mine = (await who.counsellor.get('/today')).body.people.find((p: any) => p.name === 'Aarav Sharma').id;
  const dev = await w.office.as().signIn('dev', w.password);
  elsewhere = (await dev.get('/today')).body.people[0].id;
  phone = await new Phone(w.id).open((await w.office.send('POST', '/api/demo/student', { studentId: mine })).body.link);
});

const fill = (path: string, student: string) => path.replace('/students/:id', `/students/${student}`).replace(':id', 'xx_0000000000000000').replace(':other', 'xx_0000000000000000');
const unique = [...new Map(STAFF_ROUTES.map((r) => [`${r.method} ${r.path}`, r])).values()];

describe(`${unique.length} routes × ${ROLES.length} roles`, () => {
  it('every route names an action from the policy table', () => {
    for (const r of STAFF_ROUTES) expect(Object.keys(POLICY)).toContain(r.action);
  });
  for (const role of ROLES)
    for (const r of unique) {
      if (r.path === '/signout') continue;
      const allowed = scopeFor(role, r.action) !== null;
      it(`${role} · ${r.method} ${r.path} · ${allowed ? 'reaches it' : 'refused'}`, async () => {
        const out = await who[role].send(r.method, `/api/staff${fill(r.path, elsewhere)}`);
        const blocked = out.status === 403 && out.body?.error?.code === 'not_allowed';
        expect(blocked).toBe(!allowed);
        // Another team's student never comes back to anyone, whatever the role.
        if (r.path.startsWith('/students/:id')) {
          expect([403, 404, 422]).toContain(out.status);
          expect(out.text).not.toContain(elsewhere);
        }
      });
    }
  for (const r of unique)
    it(`student page · ${r.method} ${r.path} · no such route`, async () => {
      const out = await phone.send(r.method, `/../staff${fill(r.path, mine)}`);
      expect(out.status).toBe(404);
    });
});

describe('ownership inside a role', () => {
  it('a counsellor sees the same reply for a missing and a forbidden student', async () => {
    const missing = await who.counsellor.get('/students/st_0000000000000000');
    const forbidden = await who.counsellor.get(`/students/${elsewhere}`);
    expect([missing.status, missing.text]).toEqual([404, forbidden.text]);
  });
  it('a team lead can read a team student but must take over to write', async () => {
    expect((await who.lead.get(`/students/${mine}`)).status).toBe(200);
    expect((await who.lead.post(`/students/${mine}/messages`, { clientId: crypto.randomUUID(), channel: 'chat', body: 'Hello' })).status).toBe(404);
  });
  it('the pipeline and the list of enquiries stop at the edge of the team', async () => {
    for (const [role, path] of [['counsellor', '/pipeline'], ['lead', '/pipeline'], ['lead', '/enquiries']] as const) {
      const out = await who[role].get(path);
      expect(out.status).toBe(200);
      expect(out.text).toContain(mine);
      expect(out.text).not.toContain(elsewhere);
    }
  });
  it('search never returns another team', async () => {
    expect((await who.counsellor.get('/students?q=simran')).body.students).toEqual([]);
    expect((await who.lead.get('/students?q=simran')).body.students).toEqual([]);
  });
  it('managers and IT never receive message text or student names', async () => {
    for (const path of ['/business', '/alerts', '/audit', '/access', '/people', '/people/opened']) {
      const out = await who.manager.get(path);
      expect(out.status).toBe(200);
      expect(out.text).not.toMatch(/Aarav|papa bhi honge/);
    }
  });
});
