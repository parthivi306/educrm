import { calculateJwkThumbprint } from 'jose';
import { rangeFor } from '../access/network.ts';
import { issueSignInCode } from '../access/signin.ts';
import { SYSTEM, type Ctx } from '../context.ts';
import { newId, sixDigits } from '../kit/crypto.ts';
import { badRequest, conflict } from '../kit/refusal.ts';
import { addPerson, startCode, type StartCode } from './people.ts';
import { settleRequest } from './security.ts';

export interface SetupInput {
  /** A hash of the setup code, already checked by the Worker. */
  codeHash: string;
  office: string;
  name: string;
  login: string;
  label: string;
  jwk: { kty: string; crv: string; x: string; y: string };
  ip: string | null;
  /** An IPv6 network is a whole range, so somebody has to say that it is the office's own. */
  rangeChecked: boolean;
}
export interface SetupDone extends StartCode {
  login: string;
  /** For the second step, on a computer that can't make a passkey. */
  once: string;
}

const usedCodes = (ctx: Ctx) => JSON.parse(ctx.meta('setup_codes') ?? '[]') as string[];
export const isSetUp = (ctx: Ctx): boolean => usedCodes(ctx).length > 0;

/**
 * The first minute of an office: one IT approver, one browser and one network, all in one step.
 * The code is then used up. If the last approver ever loses access, whoever runs the deployment
 * can put a new code in its secrets, and this door opens once more. Both times are in the log.
 */
export async function setUpOffice(ctx: Ctx, input: SetupInput): Promise<SetupDone> {
  const used = usedCodes(ctx);
  if (used.includes(input.codeHash)) throw conflict('This setup code was used already. Set a new SETUP_CODE on the deployment to use this page again.', 'used');
  if (input.jwk.kty !== 'EC' || input.jwk.crv !== 'P-256') throw badRequest('This browser key is not supported.');
  const range = input.ip ? rangeFor(input.ip) : null;
  if (!range) throw badRequest('The address of this network could not be read.', 'network');
  if (range.family === 'IPv6' && !input.rangeChecked) throw badRequest('Confirm that this connection belongs to the office alone.', 'range_check');
  const thumbprint = await calculateJwkThumbprint(input.jwk);
  return ctx.commit(() => {
    if (!used.length) {
      ctx.db.insert('teams', { id: 'pg', name: 'After graduation', level: 'After graduation' });
      ctx.db.insert('teams', { id: 'ug', name: 'After 12th', level: 'After 12th' });
    }
    const now = ctx.now();
    const office = ctx.db.one<{ id: string }>('SELECT id FROM offices WHERE name = ? COLLATE NOCASE', input.office)?.id ?? newId('of');
    ctx.db.run('INSERT INTO offices (id, name) VALUES (?, ?) ON CONFLICT DO NOTHING', office, input.office);

    const browser = ctx.db.one<{ id: string; status: string }>('SELECT id, status FROM devices WHERE thumbprint = ?', thumbprint);
    if (browser?.status === 'revoked') throw conflict('IT removed this browser earlier, so its key stays blocked. Use another browser.', 'browser_revoked');
    const device = browser?.id ?? newId('dv');
    if (browser) {
      ctx.db.run(`UPDATE devices SET status = 'approved', office_id = ?, approved_at = ? WHERE id = ?`, office, now, device);
      settleRequest(ctx, null, device, 'The first computer of the office');
    } else ctx.db.insert('devices', { id: device, thumbprint, public_jwk: JSON.stringify(input.jwk), label: input.label, status: 'approved', confirm: sixDigits(), office_id: office, created_at: now, approved_at: now });
    if (!ctx.db.one(`SELECT 1 AS y FROM networks WHERE cidr = ? AND office_id = ? AND status = 'approved'`, range.cidr, office))
      ctx.db.insert('networks', { id: newId('nw'), office_id: office, cidr: range.cidr, label: `${input.office}, first network`, range_checked: input.rangeChecked ? 1 : 0, created_at: now });

    const known = ctx.db.one<{ id: string; role: string }>('SELECT id, role FROM staff WHERE login = ?', input.login.trim().toLowerCase());
    if (known && known.role !== 'it') throw conflict('That login belongs to somebody who is not an IT approver. Choose another one.', 'login');
    let start: StartCode;
    let id: string;
    if (known) {
      id = known.id;
      ctx.db.run(`UPDATE staff SET status = 'active' WHERE id = ?`, id);
      ctx.db.run('INSERT INTO device_people (device_id, staff_id) VALUES (?, ?) ON CONFLICT DO NOTHING', device, id);
      ctx.alert('start_code', { staffId: id });
      start = startCode(ctx, SYSTEM, id);
    } else {
      const added = addPerson(ctx, SYSTEM, { name: input.name, login: input.login, role: 'it', teamId: null, languages: [], capacity: 1, devices: [device] });
      id = added.id;
      start = added;
    }
    ctx.setMeta('setup_codes', JSON.stringify([...used, input.codeHash]));
    ctx.audit(SYSTEM, 'workspace.setup', 'done', { target: id, detail: { first: !used.length, office: input.office, family: range.family } });
    return { login: input.login.trim().toLowerCase(), code: start.code, hours: start.hours, once: issueSignInCode(ctx, null, id, 'setup') };
  });
}
