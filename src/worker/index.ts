import { maskIp } from './access/network.ts';
import type { Env } from './env.ts';
import { isWorkspaceId, newWorkspaceId, sha256 } from './kit/crypto.ts';
import { isLocal } from './kit/host.ts';
import { setup } from './routes/setup.ts';

export { Lobby } from './lobby.ts';
export { Workspace } from './workspace.ts';

const MAX_BODY = 80_000;

function headersFor(url: URL, html: boolean): Record<string, string> {
  const socket = url.protocol === 'https:' ? `wss://${url.host}` : `ws://${url.host}`;
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    ...(url.protocol === 'https:' ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    ...(html
      ? {
          'cache-control': 'no-store',
          'x-frame-options': 'DENY',
          'permissions-policy': 'camera=(self), microphone=(self), publickey-credentials-get=(self), publickey-credentials-create=(self), geolocation=(), display-capture=(), usb=(), payment=()',
          'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ${socket}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
        }
      : {}),
  };
}
function finish(response: Response, url: URL, html = false): Response {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(headersFor(url, html))) out.headers.set(k, v);
  return out;
}
const refuse = (url: URL, status: number, code: string, message: string) =>
  finish(new Response(JSON.stringify({ error: { code, message } }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }), url);

function surfaceOf(url: URL, env: Env): 'staff' | 'student' {
  if (env.SURFACE !== 'both') return env.SURFACE;
  return env.STUDENT_ORIGIN && url.host === new URL(env.STUDENT_ORIGIN).host ? 'student' : 'staff';
}

/** Set by Cloudflare's edge. A client can't choose it, and no other forwarding header is read. */
function clientIp(request: Request, url: URL): string | null {
  return request.headers.get('cf-connecting-ip') ?? (isLocal(url) ? '127.0.0.1' : null);
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const surface = surfaceOf(url, env);

    if (!url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(url, 405, 'method', 'Not allowed.');
      const file = /\.(svg|png|ico|txt|webmanifest|js|css|woff2)$/.test(url.pathname);
      const page = file ? url.pathname : surface === 'staff' ? '/staff.html' : '/student.html';
      const asset = await env.ASSETS.fetch(new Request(new URL(page, url), { method: request.method }));
      // The start page of an office is its own door, so the page is told before it draws anything.
      const office = !file && surface === 'staff' && env.MODE === 'office';
      return finish(office ? new HTMLRewriter().on('html', { element: (e) => void e.setAttribute('data-mode', 'office') }).transform(asset) : asset, url, !file);
    }

    // Browsers always send Origin with a change. A page on another site is refused here.
    const live = request.headers.get('upgrade') === 'websocket';
    const hook = url.pathname.startsWith('/api/hooks/');
    if ((request.method !== 'GET' || live) && !hook && request.headers.get('origin') !== url.origin) return refuse(url, 403, 'origin', 'This request came from another site.');
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return refuse(url, 413, 'too_large', 'That is too much text for one request.');

    if (url.pathname === '/api/config') {
      return finish(Response.json({ surface, demo: env.MODE === 'demo', studentOrigin: env.STUDENT_ORIGIN, staffOrigin: env.STAFF_ORIGIN, serverTime: Date.now() }, { headers: { 'cache-control': 'no-store' } }), url);
    }
    const ip = clientIp(request, url);
    if (url.pathname === '/api/setup') {
      if (env.MODE !== 'office' || surface !== 'staff') return refuse(url, 404, 'not_found', 'Not found.');
      return finish(await setup(request, env, ip), url);
    }
    if (url.pathname === '/api/workspaces') {
      if (env.MODE !== 'demo' || surface !== 'staff' || request.method !== 'POST') return refuse(url, 404, 'not_found', 'Not found.');
      const entry = isLocal(url) ? { ok: true, message: '' } : await env.LOBBY.getByName('lobby').admit(sha256(maskIp(ip)));
      if (!entry.ok) return refuse(url, 429, 'slow_down', entry.message);
      const id = newWorkspaceId(env.MASTER_KEY);
      const made = await env.WORKSPACE.getByName(id).createDemo(id);
      return made.ok ? finish(Response.json({ workspace: id, opener: made.opener }, { headers: { 'cache-control': 'no-store' } }), url) : refuse(url, 503, 'fault', 'The test workspace could not be opened. Please try again.');
    }

    const id = hook ? (url.pathname.split('/')[4] ?? '') : live ? (url.searchParams.get('w') ?? '') : (request.headers.get('x-workspace') ?? '');
    if (!isWorkspaceId(env.MASTER_KEY, id)) return refuse(url, 404, 'no_workspace', 'This workspace has ended or never existed.');

    // Anything a client put in an internal header is overwritten before it is forwarded.
    const headers = new Headers(request.headers);
    for (const name of [...headers.keys()]) if (name.startsWith('x-int-')) headers.delete(name);
    headers.set('x-int-surface', surface);
    if (ip) headers.set('x-int-ip', ip);
    const response = await env.WORKSPACE.getByName(id).fetch(new Request(request, { headers }));
    return live && response.status === 101 ? response : finish(response, url);
  },
} satisfies ExportedHandler<Env>;
