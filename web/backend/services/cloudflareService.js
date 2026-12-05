/**
 * Cloudflare DNS Service (Q-20)
 *
 * Manages DNS records for production subdomains and custom CNAME domains
 * via the Cloudflare API.
 *
 * Env vars:
 *   CLOUDFLARE_API_TOKEN   — scoped API token (Zone:DNS:Edit, Zone:Zone:Read)
 *   CLOUDFLARE_ZONE_ID     — zone ID for the hosting domain (e.g. codebase.guru)
 *   CLOUDFLARE_ZONE_DOMAIN — the zone domain (default: "codebase.guru")
 *   CDN_ORIGIN_HOST        — where the CDN bucket is publicly reachable
 *                            (e.g. "f004.backblazeb2.com" or a CF Worker)
 *
 * When CLOUDFLARE_API_TOKEN is unset, all operations no-op with a warning.
 * This allows the codebase to run without Cloudflare in dev/staging.
 */
import { createLogger } from '../lib/logger.js';
import { env } from '../lib/env.js';

const log = createLogger('Cloudflare');

const CF_API = 'https://api.cloudflare.com/client/v4';

export const TLS_AUTOMATION_CONTRACT = Object.freeze({
  firstParty: Object.freeze({
    routing: 'proxied-cname',
    tls: 'cloudflare-universal-ssl',
    minTlsVersion: '1.2',
    automation: 'createSubdomainRecord',
  }),
  customDomains: Object.freeze({
    routing: 'cloudflare-for-saas-custom-hostname',
    tls: 'ssl-for-saas-dv',
    minTlsVersion: '1.2',
    ownershipCheck: 'cname-or-a-record-verification',
    automation: 'addCustomHostname',
  }),
});

function getConfig() {
  return {
    token: env.CLOUDFLARE_API_TOKEN,
    zoneId: env.CLOUDFLARE_ZONE_ID,
    zoneDomain: env.CLOUDFLARE_ZONE_DOMAIN || 'codebase.guru',
    cdnOrigin: env.CDN_ORIGIN_HOST,
  };
}

/**
 * Check if Cloudflare is configured.
 */
export function isCloudflareConfigured() {
  const cfg = getConfig();
  return !!(cfg.token && cfg.zoneId);
}

async function cfFetch(path, options = {}) {
  const cfg = getConfig();
  if (!cfg.token || !cfg.zoneId) {
    log.debug('Cloudflare not configured — skipping', { path });
    return null;
  }

  const url = `${CF_API}${path}`;
  const resp = await fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
      ...options.headers,
    },
    // Hard timeout so stuck Cloudflare API calls don't pin a worker.
    signal: options.signal ?? AbortSignal.timeout(30_000),
  });

  const data = await resp.json();
  if (!data.success) {
    const errors = data.errors?.map(e => e.message).join(', ') || 'Unknown error';
    log.warn('Cloudflare API error', { path, errors });
    throw new Error(`Cloudflare: ${errors}`);
  }
  return data.result;
}

/**
 * The DNS name already has a record this call did not create. Thrown instead
 * of repointing it: the zone also carries platform records, and a vanity slug
 * must never be able to move one.
 */
export class DnsRecordTakenError extends Error {
  constructor(hostname) {
    super(`DNS name ${hostname} is already in use`);
    this.name = 'DnsRecordTakenError';
    this.code = 'DNS_RECORD_TAKEN';
    this.hostname = hostname;
  }
}

/**
 * Create a CNAME record for a subdomain. Never modifies an existing record:
 * when any record already answers for the name it throws DnsRecordTakenError.
 *
 * @param {string} subdomain — just the subdomain part (e.g. "abc123" for abc123.codebase.guru)
 * @param {string} target — CNAME target (e.g. CDN origin hostname)
 * @param {boolean} [proxied=true] — whether Cloudflare proxies (orange cloud)
 * @returns {{ id: string, hostname: string } | null}
 */
export async function createSubdomainRecord(subdomain, target, proxied = true) {
  const cfg = getConfig();
  if (!cfg.token) return null;

  const hostname = `${subdomain}.${cfg.zoneDomain}`;
  const effectiveTarget = target || cfg.cdnOrigin;
  if (!effectiveTarget) {
    log.warn('No CDN origin configured — cannot create DNS record', { subdomain });
    return null;
  }

  if (await findRecord(hostname)) throw new DnsRecordTakenError(hostname);

  // Create new record
  const record = await cfFetch(`/zones/${cfg.zoneId}/dns_records`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'CNAME',
      name: subdomain,
      content: effectiveTarget,
      proxied,
      ttl: 1, // auto (Cloudflare manages when proxied)
    }),
  });

  log.info('Created DNS record', { hostname, target: effectiveTarget, id: record?.id });
  return record ? { id: record.id, hostname } : null;
}

/**
 * Delete a DNS record by its Cloudflare record ID.
 */
export async function deleteRecord(recordId) {
  const cfg = getConfig();
  if (!cfg.token || !recordId) return;

  await cfFetch(`/zones/${cfg.zoneId}/dns_records/${recordId}`, {
    method: 'DELETE',
  });
  log.info('Deleted DNS record', { recordId });
}

/**
 * Verify that a hostname's CNAME points at the expected target.
 * Uses DNS resolution, not Cloudflare API — works for domains on any registrar.
 *
 * @param {string} hostname — the full hostname to check (e.g. "myapp.example.com")
 * @param {string} expectedTarget — what the CNAME should resolve to
 * @returns {{ verified: boolean, actual: string | null }}
 */
export async function verifyCname(hostname, expectedTarget) {
  try {
    const dns = await import('node:dns/promises');
    const records = await dns.resolveCname(hostname);
    const match = records.some(r =>
      r.toLowerCase() === expectedTarget.toLowerCase() ||
      r.toLowerCase().endsWith(`.${expectedTarget.toLowerCase()}`),
    );
    return { verified: match, actual: records[0] || null };
  } catch (err) {
    // ENOTFOUND, ENODATA — CNAME not set yet
    return { verified: false, actual: null, error: err.code };
  }
}

function configuredAddressTargets() {
  return String(env.CDN_ORIGIN_A_RECORDS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

async function resolveAddresses(dns, hostname) {
  const results = [];
  for (const resolver of ['resolve4', 'resolve6']) {
    try {
      const records = await dns[resolver](hostname);
      results.push(...records.map((record) => String(record).toLowerCase()));
    } catch {
      // No A/AAAA records for this family; the caller reports the combined result.
    }
  }
  return results;
}

/**
 * Verify that a hostname points to the Codebase edge via either CNAME or A/AAAA.
 * Apex domains cannot use CNAMEs on many DNS providers, so production accepts
 * explicit address records when CDN_ORIGIN_A_RECORDS is configured.
 */
export async function verifyDomainTarget(hostname, expectedTarget, expectedAddresses = configuredAddressTargets()) {
  const cname = await verifyCname(hostname, expectedTarget);
  if (cname.verified) {
    return { ...cname, method: 'cname' };
  }

  const expected = expectedAddresses.map((record) => String(record).trim().toLowerCase()).filter(Boolean);
  if (expected.length === 0) {
    return { ...cname, method: 'cname', expectedAddresses: [] };
  }

  try {
    const dns = await import('node:dns/promises');
    const addresses = await resolveAddresses(dns, hostname);
    const match = addresses.some((record) => expected.includes(record));
    return {
      verified: match,
      method: match ? 'address' : 'none',
      actual: cname.actual || addresses[0] || null,
      actualAddresses: addresses,
      expectedAddresses: expected,
      error: match ? undefined : cname.error,
    };
  } catch (err) {
    return {
      verified: false,
      method: 'none',
      actual: cname.actual,
      expectedAddresses: expected,
      error: err.code || cname.error,
    };
  }
}

/**
 * Add a custom domain to Cloudflare (for SaaS / SSL for SaaS).
 * Creates a CNAME record on the zone that proxies the custom domain.
 *
 * @param {string} customHostname — the user's domain (e.g. "myapp.example.com")
 * @param {string} fallbackOrigin — where to route traffic (e.g. "sites.codebase.guru")
 * @returns {{ id: string } | null}
 */
export async function addCustomHostname(customHostname, fallbackOrigin) {
  const cfg = getConfig();
  if (!cfg.token) return null;

  // Cloudflare for SaaS: create a custom hostname entry
  // This requires the Cloudflare for SaaS add-on on the zone
  try {
    const result = await cfFetch(`/zones/${cfg.zoneId}/custom_hostnames`, {
      method: 'POST',
      body: JSON.stringify({
        hostname: customHostname,
        ssl: {
          method: 'http',
          type: 'dv',
          settings: {
            min_tls_version: '1.2',
          },
        },
        custom_origin_server: fallbackOrigin || `sites.${cfg.zoneDomain}`,
      }),
    });
    log.info('Added custom hostname', { hostname: customHostname, id: result?.id });
    return result ? { id: result.id } : null;
  } catch (err) {
    log.warn('Custom hostname creation failed', { hostname: customHostname, error: err.message });
    return null;
  }
}

/**
 * Remove a custom hostname from Cloudflare.
 */
export async function removeCustomHostname(customHostnameId) {
  const cfg = getConfig();
  if (!cfg.token || !customHostnameId) return;

  await cfFetch(`/zones/${cfg.zoneId}/custom_hostnames/${customHostnameId}`, {
    method: 'DELETE',
  });
  log.info('Removed custom hostname', { id: customHostnameId });
}

// ─── Helpers ────────────────────────────────────────────────────────

// Any type: an A or TXT record on the name is just as much someone else's.
async function findRecord(hostname) {
  const cfg = getConfig();
  const result = await cfFetch(
    `/zones/${cfg.zoneId}/dns_records?name=${encodeURIComponent(hostname)}`,
  );
  return result?.[0] || null;
}
