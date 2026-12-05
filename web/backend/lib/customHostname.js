/**
 * Validation for customer-supplied custom domains.
 *
 * A hostname under one of the platform's own zones (published sites, preview
 * origins, the app itself) is never a customer domain: registering it would
 * route platform traffic, or another customer's site, to the caller.
 */
const BUILTIN_PLATFORM_ZONES = ['codebase.guru', 'codebase.tools', 'codebase.design', 'codebase.app'];
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function zoneOf(value) {
  const zone = String(value || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  return zone || null;
}

export function platformZones(env = process.env) {
  const zones = [
    ...BUILTIN_PLATFORM_ZONES,
    zoneOf(env.PUBLISHED_SITES_DOMAIN),
    zoneOf(env.PREVIEW_DOMAIN),
    zoneOf(env.CLOUDFLARE_ZONE_DOMAIN),
  ].filter(Boolean);
  return [...new Set(zones)];
}

export function isPlatformHostname(hostname, env = process.env) {
  return platformZones(env).some((zone) => hostname === zone || hostname.endsWith(`.${zone}`));
}

/**
 * Lowercased hostname without a trailing dot, or null when it is not a
 * plausible public DNS name (at least two labels, valid label syntax).
 */
export function normalizeCustomHostname(raw) {
  if (typeof raw !== 'string') return null;
  const hostname = raw.trim().toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname.length > 253) return null;
  const labels = hostname.split('.');
  if (labels.length < 2 || !labels.every((label) => DNS_LABEL.test(label))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null; // an IP address, not a name
  return hostname;
}
