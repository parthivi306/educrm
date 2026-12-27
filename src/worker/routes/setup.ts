import { z } from 'zod';
import { maskIp, rangeFor } from '../access/network.ts';
import type { Env } from '../env.ts';
import { officeWorkspaceId, sameText, sha256 } from '../kit/crypto.ts';

/** Long enough that nobody can guess it, so wrong tries need no counting. */
const CODE_LENGTH = 24;

const body = z.object({
  code: z.string().trim().max(200),
  office: z.string().trim().min(2, 'Name this office, for example Gurugram.').max(60),
  name: z.string().trim().min(2, 'Enter your full name.').max(60),
  login: z.string().trim().min(2, 'Choose a login.').max(30),
  label: z.string().trim().min(1).max(60),
  jwk: z.object({ kty: z.string(), crv: z.string(), x: z.string().max(100), y: z.string().max(100) }),
  rangeChecked: z.boolean().default(false),
});
const reply = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
const refuse = (status: number, code: string, message: string, extra = {}) => reply({ error: { code, message, ...extra } }, status);

/** Office deployments only. Says whether the office exists yet, and creates it once for whoever holds the setup code. */
export async function setup(request: Request, env: Env, ip: string | null): Promise<Response> {
  const workspace = officeWorkspaceId(env.MASTER_KEY);
  const office = env.WORKSPACE.getByName(workspace);
  if (request.method === 'GET') return reply({ workspace, ready: await office.isSetUp(), network: { address: maskIp(ip), family: ip ? (rangeFor(ip)?.family ?? null) : null } });
  if (request.method !== 'POST') return refuse(405, 'method', 'Not allowed.');
  if ((env.SETUP_CODE ?? '').length < CODE_LENGTH) return refuse(503, 'no_code', `This deployment has no setup code yet. Add a secret named SETUP_CODE with at least ${CODE_LENGTH} random characters.`);
  const read = body.safeParse(await request.json().catch(() => null));
  if (!read.success) return refuse(422, 'invalid', read.error.issues[0]?.message ?? 'Check the details and try again.', { field: read.error.issues[0]?.path.join('.') });
  const { code, ...input } = read.data;
  if (!sameText(code, env.SETUP_CODE!)) return refuse(403, 'wrong_code', 'That is not the setup code of this deployment.');
  const out = await office.setUpOffice(workspace, { ...input, codeHash: sha256(code), ip });
  return out.ok ? reply({ workspace, ...out.done }) : refuse(out.status, out.code, out.message);
}
