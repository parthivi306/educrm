import ipaddr from 'ipaddr.js';
import { HOUR } from '../../shared/time.ts';
import type { Ctx } from '../context.ts';
import { newId } from '../kit/crypto.ts';

export interface Seen {
  /** Address as the Cloudflare edge saw it, or null when it could not be read. */
  ip: string | null;
}

function parse(ip: string) {
  try {
    const address = ipaddr.parse(ip);
    // ::ffff:203.0.113.5 is an IPv4 client and is compared as one.
    return address.kind() === 'ipv6' && (address as ipaddr.IPv6).isIPv4MappedAddress() ? (address as ipaddr.IPv6).toIPv4Address() : address;
  } catch {
    return null;
  }
}

/** Safe to show and to log: enough to recognise a network, not to locate a person. */
export function maskIp(ip: string | null): string {
  const address = ip ? parse(ip) : null;
  if (!address) return 'unknown address';
  if (address.kind() === 'ipv4') {
    const p = (address as ipaddr.IPv4).octets;
    return address.range() === 'loopback' ? 'this computer' : `${p[0]}.${p[1]}.${p[2]}.•`;
  }
  if (address.range() === 'loopback') return 'this computer';
  return `${(address as ipaddr.IPv6).parts.slice(0, 4).map((x) => x.toString(16)).join(':')}:•`;
}

/** One exact IPv4 address, or the /64 an IPv6 connection belongs to. */
export function rangeFor(ip: string): { cidr: string; family: 'IPv4' | 'IPv6' } | null {
  const address = parse(ip);
  if (!address) return null;
  if (address.kind() === 'ipv4') return { cidr: `${address.toString()}/32`, family: 'IPv4' };
  if (address.range() === 'loopback') return { cidr: '::1/128', family: 'IPv6' };
  const parts = (address as ipaddr.IPv6).parts;
  return { cidr: `${new ipaddr.IPv6([...parts.slice(0, 4), 0, 0, 0, 0]).toString()}/64`, family: 'IPv6' };
}

export function validRange(cidr: string): string | null {
  try {
    const [address, bits] = ipaddr.parseCIDR(cidr.trim());
    // Anything wider than a normal office line is refused outright.
    if (address.kind() === 'ipv4' ? bits < 24 : bits < 48) return null;
    return `${address.toString()}/${bits}`;
  } catch {
    const single = rangeFor(cidr.trim());
    return single?.family === 'IPv4' ? single.cidr : null;
  }
}

/** Turned down by IT. The same connection may ask again after this long. */
const REFUSED_FOR = 12 * HOUR;
/**
 * A registered computer came in over a connection nobody has approved. It stays refused. IT sees the
 * address once under Access and decides, so that nobody has to look up and type an office's address.
 */
export function askForNetwork(ctx: Ctx, seen: Seen, deviceId: string): void {
  const range = seen.ip ? rangeFor(seen.ip) : null;
  const device = ctx.db.one<{ office_id: string | null; label: string; asset_tag: string | null }>('SELECT office_id, label, asset_tag FROM devices WHERE id = ?', deviceId);
  if (!range || !device?.office_id) return;
  if (ctx.db.one(`SELECT 1 AS y FROM networks WHERE cidr = ? AND office_id = ? AND (status = 'asked' OR (status = 'refused' AND created_at > ?))`, range.cidr, device.office_id, ctx.now() - REFUSED_FOR)) return;
  const network = maskIp(seen.ip);
  ctx.commit(() => {
    ctx.db.run(`DELETE FROM networks WHERE cidr = ? AND office_id = ? AND status = 'refused'`, range.cidr, device.office_id);
    // A laptop that travels asks from every hotel. The newest ten are enough to decide about.
    ctx.db.run(`DELETE FROM networks WHERE status = 'asked' AND id NOT IN (SELECT id FROM networks WHERE status = 'asked' ORDER BY created_at DESC LIMIT 9)`);
    ctx.db.insert('networks', { id: newId('nw'), office_id: device.office_id, cidr: range.cidr, label: [device.label, device.asset_tag].filter(Boolean).join(', '), status: 'asked', created_at: ctx.now() });
    ctx.audit({ kind: 'visitor', id: null, deviceId, network }, 'network.ask', 'refused', { target: deviceId, reason: 'network_not_approved' });
    ctx.alert('network_mismatch', { deviceId, network });
    ctx.touch('devices');
  });
}

/** Finds an approved network of this office that contains the address. No match means no access. */
export function matchNetwork(ctx: Ctx, seen: Seen, officeId: string | null): { id: string; label: string } | null {
  const address = seen.ip ? parse(seen.ip) : null;
  if (!address || !officeId) return null;
  const rows = ctx.db.all<{ id: string; label: string; cidr: string }>(`SELECT id, label, cidr FROM networks WHERE office_id = ? AND status = 'approved'`, officeId);
  for (const row of rows) {
    try {
      const [range, bits] = ipaddr.parseCIDR(row.cidr);
      if (range.kind() !== address.kind()) continue;
      const inside = address.kind() === 'ipv4' ? (address as ipaddr.IPv4).match(range as ipaddr.IPv4, bits) : (address as ipaddr.IPv6).match(range as ipaddr.IPv6, bits);
      if (inside) return { id: row.id, label: row.label };
    } catch {
      // A damaged row can't approve anyone.
    }
  }
  return null;
}
