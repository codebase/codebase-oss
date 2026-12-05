/**
 * Domain Routes (Q-20) — mounted at /api/domains.
 *
 * Manages production domain bindings for published projects.
 * Orchestrates between Convex (state), Cloudflare (DNS), and CDN (files).
 */
import { Router } from 'express';
import { requireAuthOrSession, requireScope } from './oauth.js';
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import {
  addCustomHostname,
  createSubdomainRecord,
  deleteRecord,
  removeCustomHostname,
  verifyDomainTarget,
} from '../services/cloudflareService.js';
import { projectService } from '../services/projectService.js';
import { isPlatformHostname, normalizeCustomHostname } from '../lib/customHostname.js';
import { isReservedSlug } from '../lib/reservedSlugs.js';
import { publishEntitlementRefusal } from '../services/publishGate.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('DomainRoutes');
const router = Router();

// Pointing a hostname at a project puts it on the public web. The browser
// session carries deploys:write; a bearer token (CLI, MCP, agent) must have
// been granted it explicitly. Reads stay open to any authenticated owner.
const requirePublish = requireScope('deploys:write');

let _internal = null;
async function getInternalApi() {
  if (!_internal?.projectDomains) {
    try {
      _internal = (await import('../../convex/_generated/api.js')).internal;
    } catch { /* codegen not run */ }
  }
  return _internal;
}

function getUserId(req) {
  return req.auth?.sub || req.session?.userId || req.user?.id || null;
}

async function requireOwnedProject(req, res, projectId) {
  const userId = getUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }

  const project = await projectService.getProject(projectId);
  if (!project || project.userId !== userId) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }

  return { project, userId };
}

/** The deploy routes' paid-plan gate: a domain is publishing too. */
async function refuseUnentitled(res, userId) {
  const refusal = await publishEntitlementRefusal(userId);
  if (!refusal) return false;
  res.status(refusal.status).json(refusal.body);
  return true;
}

// ─── List domains for the signed-in user ───────────────────────────
router.get(['/api/domains', '/domains'], requireAuthOrSession, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const internal = await getInternalApi();
    if (!internal) return res.status(503).json({ error: 'Domain service unavailable' });
    const domains = await convexQuery(internal.projectDomains.listByUser, { userId });
    res.json({ domains });
  } catch (err) {
    log.warn('List user domains failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list domains' });
  }
});

// ─── List domains for a project ────────────────────────────────────
router.get(['/api/domains/:projectId', '/domains/:projectId'], requireAuthOrSession, async (req, res) => {
  try {
    const owned = await requireOwnedProject(req, res, req.params.projectId);
    if (!owned) return;

    const internal = await getInternalApi();
    if (!internal) return res.status(503).json({ error: 'Domain service unavailable' });
    const domains = await convexQuery(internal.projectDomains.listByProject, {
      projectId: req.params.projectId,
    });
    res.json({ domains });
  } catch (err) {
    log.warn('List domains failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list domains' });
  }
});

// ─── Claim a vanity slug ───────────────────────────────────────────
// Convex holds the claim before any DNS exists, so two callers can never
// both create a record for one name; a DNS failure releases a fresh claim.
router.post(['/api/domains/slug', '/domains/slug'], requireAuthOrSession, requirePublish, async (req, res) => {
  const { projectId } = req.body || {};
  if (!projectId || !req.body?.slug) {
    return res.status(400).json({ error: 'projectId and slug are required' });
  }
  const slug = String(req.body.slug).toLowerCase();

  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug)) {
    return res.status(400).json({ error: 'Slug must be 1-63 lowercase alphanumeric characters or hyphens' });
  }
  if (isReservedSlug(slug)) {
    return res.status(400).json({ error: `"${slug}" is reserved. Choose another name.`, code: 'SLUG_RESERVED' });
  }

  try {
    const owned = await requireOwnedProject(req, res, projectId);
    if (!owned) return;
    if (await refuseUnentitled(res, owned.userId)) return;

    const internal = await getInternalApi();
    if (!internal) return res.status(503).json({ error: 'Domain service unavailable' });

    const claimArgs = { projectId, userId: owned.userId, slug };
    let claim;
    try {
      claim = await convexMutation(internal.projectDomains.claimSlug, claimArgs);
    } catch (err) {
      if (/already taken/.test(err.message)) return res.status(409).json({ error: err.message, code: 'SLUG_TAKEN' });
      if (/reserved/.test(err.message)) return res.status(400).json({ error: err.message, code: 'SLUG_RESERVED' });
      throw err;
    }

    if (!claim?.cloudflareDnsRecordId) {
      let dnsResult;
      try {
        dnsResult = await createSubdomainRecord(slug);
      } catch (err) {
        if (claim?.created) {
          await convexMutation(internal.projectDomains.releaseSlug, { projectId, slug }).catch((releaseErr) => {
            log.warn('Releasing slug after DNS failure failed', { slug, error: releaseErr.message });
          });
        }
        if (err.code === 'DNS_RECORD_TAKEN') {
          return res.status(409).json({ error: `"${slug}" is already in use. Choose another name.`, code: 'SLUG_TAKEN' });
        }
        log.warn('Slug DNS record creation failed', { slug, error: err.message });
        return res.status(502).json({ error: 'The DNS record could not be created. Try again shortly.' });
      }
      if (dnsResult?.id) {
        await convexMutation(internal.projectDomains.claimSlug, { ...claimArgs, cloudflareDnsRecordId: dnsResult.id });
      }
    }

    const zoneDomain = process.env.CLOUDFLARE_ZONE_DOMAIN || 'codebase.guru';
    res.json({
      hostname: `${slug}.${zoneDomain}`,
      url: `https://${slug}.${zoneDomain}`,
    });
  } catch (err) {
    log.warn('Slug claim failed', { slug, error: err.message });
    res.status(500).json({ error: 'Failed to claim the slug' });
  }
});

// ─── Register a custom CNAME domain ───────────────────────────────
router.post(['/api/domains/cname', '/domains/cname'], requireAuthOrSession, requirePublish, async (req, res) => {
  const { projectId, deployTarget, deployTargetUrl } = req.body || {};
  if (!projectId || !req.body?.hostname) {
    return res.status(400).json({ error: 'projectId and hostname are required' });
  }
  const hostname = normalizeCustomHostname(req.body.hostname);
  if (!hostname) {
    return res.status(400).json({ error: 'hostname must be a valid domain name, like shop.example.com' });
  }
  if (isPlatformHostname(hostname)) {
    return res.status(400).json({ error: 'That hostname belongs to Codebase and cannot be used as a custom domain' });
  }

  const zoneDomain = process.env.CLOUDFLARE_ZONE_DOMAIN || 'codebase.guru';
  const cnameTarget = `sites.${zoneDomain}`;

  try {
    const owned = await requireOwnedProject(req, res, projectId);
    if (!owned) return;
    if (await refuseUnentitled(res, owned.userId)) return;

    const internal = await getInternalApi();
    if (!internal) return res.status(503).json({ error: 'Domain service unavailable' });

    await convexMutation(internal.projectDomains.registerCname, {
      projectId,
      userId: owned.userId,
      hostname: hostname.toLowerCase(),
      deployTarget: deployTarget || 'codebase',
      deployTargetUrl,
      cnameTarget,
    });

    res.json({
      hostname: hostname.toLowerCase(),
      cnameTarget,
      status: 'pending',
      instructions: `Add a CNAME record pointing ${hostname} to ${cnameTarget} in your DNS provider.`,
    });
  } catch (err) {
    const status = err.message.includes('already registered') ? 409 : 500;
    res.status(status).json({ error: err.message });
  }
});

// ─── Check CNAME verification status ──────────────────────────────
// A GET, but a verified domain is provisioned (Cloudflare hostname + TLS),
// so it needs the publish scope like the other mutations.
router.get(['/api/domains/verify/:hostname', '/domains/verify/:hostname'], requireAuthOrSession, requirePublish, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  const zoneDomain = process.env.CLOUDFLARE_ZONE_DOMAIN || 'codebase.guru';
  const cnameTarget = `sites.${zoneDomain}`;
  const hostname = req.params.hostname.toLowerCase();

  try {
    const internal = await getInternalApi();
    if (!internal) return res.status(503).json({ error: 'Domain service unavailable' });

    const domain = await convexQuery(internal.projectDomains.getByHostname, { hostname });
    if (!domain || domain.userId !== userId || domain.type !== 'cname') {
      return res.status(404).json({ error: 'Domain not found' });
    }

    const expectedTarget = domain.cnameTarget || cnameTarget;
    const result = await verifyDomainTarget(hostname, expectedTarget);

    if (!result.verified) {
      return res.json(result);
    }
    if (await refuseUnentitled(res, userId)) return;

    const customHostname = await addCustomHostname(hostname, expectedTarget);
    await convexMutation(internal.projectDomains.updateCnameStatus, {
      hostname,
      cnameStatus: 'verified',
      verifiedAt: Date.now(),
      tlsStatus: 'pending',
      cloudflareCustomHostnameId: customHostname?.id,
    });

    res.json({
      ...result,
      tlsStatus: 'pending',
      cloudflareCustomHostnameId: customHostname?.id,
    });
  } catch (err) {
    log.warn('Custom domain verification failed', { hostname, error: err.message });
    res.status(500).json({ error: 'Verification check failed' });
  }
});

// ─── Remove a domain ──────────────────────────────────────────────
router.delete(['/api/domains/:hostname', '/domains/:hostname'], requireAuthOrSession, requirePublish, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const internal = await getInternalApi();
    if (!internal) return res.status(503).json({ error: 'Domain service unavailable' });

    // Only the record ids this row stored are deleted, never a record found
    // by name: the zone also holds platform records.
    const domain = await convexQuery(internal.projectDomains.getByHostname, {
      hostname: req.params.hostname.toLowerCase(),
    });
    if (!domain || domain.userId !== userId) {
      return res.status(404).json({ error: 'Domain not found' });
    }

    if (domain.cloudflareDnsRecordId) {
      await deleteRecord(domain.cloudflareDnsRecordId);
    }
    if (domain.cloudflareCustomHostnameId) {
      await removeCustomHostname(domain.cloudflareCustomHostnameId);
    }

    await convexMutation(internal.projectDomains.remove, {
      hostname: req.params.hostname.toLowerCase(),
      userId,
    });

    res.json({ deleted: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
