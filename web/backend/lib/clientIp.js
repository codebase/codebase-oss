/**
 * The one place the backend decides who a request came from.
 *
 * Production traffic is Cloudflare -> Caddy -> Express. Caddy trusts only
 * Cloudflare's published ranges, resolves the visitor from CF-Connecting-IP,
 * and REPLACES X-Forwarded-For with that single address (deploy/caddy). So
 * exactly one hop — Caddy, our direct peer — is trusted, which is what
 * Express's `trust proxy 1` encodes: the client is the LAST X-Forwarded-For
 * entry, the one our own proxy wrote.
 *
 * The first entry is whatever the caller typed. Parsing X-Forwarded-For[0]
 * let anyone mint a fresh identity per request by rotating the header, which
 * reset every per-IP limit keyed on it.
 *
 * Works for Express requests (uses req.ip, already derived with the same
 * rule) and raw http.IncomingMessage upgrade requests (applies the rule
 * itself), so HTTP and the WebSocket upgrade can never disagree.
 */
import net from 'node:net';

export function normalizeIp(value) {
  let ip = String(value || '').trim();
  if (!ip) return null;
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  const mapped = ip.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) ip = mapped[1];
  return net.isIP(ip) ? ip.toLowerCase() : null;
}

function lastForwardedHop(header) {
  const joined = Array.isArray(header) ? header.join(',') : String(header || '');
  const hops = joined.split(',').map((hop) => hop.trim()).filter(Boolean);
  return hops.length > 0 ? hops[hops.length - 1] : null;
}

export function clientIp(req) {
  if (typeof req?.ip === 'string' && req.ip) {
    return normalizeIp(req.ip) || 'unknown';
  }
  const forwarded = lastForwardedHop(req?.headers?.['x-forwarded-for']);
  return normalizeIp(forwarded) || normalizeIp(req?.socket?.remoteAddress) || 'unknown';
}
