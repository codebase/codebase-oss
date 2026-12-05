import { Router } from 'express';
import path from 'node:path';
import { convexQuery } from '../lib/convexClient.js';
import { env } from '../lib/env.js';
import { createLogger } from '../lib/logger.js';
import { readPublishedSiteObject } from '../services/cdnPublishService.js';

const router = Router();
const log = createLogger('PublishedSites');
const PROJECT_ID = /^[A-Za-z0-9_-]{1,128}$/;

function requestHostname(req) {
  return String(req.headers.host || '').split(':')[0].toLowerCase().replace(/\.$/, '');
}

function sitePath(reqPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPath || '/');
  } catch {
    return null;
  }
  const normalized = decoded.replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return `${normalized}index.html`;
  if (normalized.includes('\\') || normalized.includes('\0')) return null;
  if (normalized.split('/').some((segment) => segment === '..' || segment === '.')) return null;
  // A Next static export with a relative assetPrefix (scaffold-base) makes a
  // nested page ask for <route>/_next/...; the build only ever has _next/ at
  // the root, and the SPA fallback would hand the script tag HTML instead.
  return normalized.replace(/^(?:[^/]+\/)+(?=_next\/)/, '');
}

function isMissingObject(error) {
  return error?.name === 'NoSuchKey'
    || error?.name === 'NotFound'
    || error?.$metadata?.httpStatusCode === 404;
}

// Every published site carries a machine-readable "source included" marker:
// a manifest the site serves itself (never read from the bucket, so a user's
// build cannot shadow or forge it) plus headers that point at it. Agents and
// crawlers can tell a Codebase site from an opaque hosted artifact without
// Codebase touching the user's HTML.
const SOURCE_MANIFEST_PATH = '.well-known/codebase.json';

function publicAppUrl() {
  return String(env.NEXT_PUBLIC_APP_URL || 'https://codebase.design').trim().replace(/\/+$/, '');
}

export function sourceManifest(projectId) {
  const app = publicAppUrl();
  return {
    generator: 'Codebase',
    generatorUrl: app,
    projectId,
    sourceIncluded: true,
    source: {
      // The owner's API key (projects:read) downloads the full project tree.
      export: `${app}/api/v1/projects/${encodeURIComponent(projectId)}/export`,
      docs: `${app}/agents`,
    },
  };
}

const TAKEN_DOWN_PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">'
  + '<title>Site unavailable</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1rem">'
  + '<h1>This site has been taken down</h1><p>It is no longer available on Codebase.</p></body></html>';

/** The first key that exists; only a missing object moves on to the next. */
async function loadObject(keys) {
  for (let i = 0; i < keys.length; i += 1) {
    try {
      return await readPublishedSiteObject(keys[i]);
    } catch (error) {
      if (i === keys.length - 1 || !isMissingObject(error)) throw error;
    }
  }
  throw new Error('No site object keys to read');
}

// This router is mounted before the Codebase API CORS and rate-limit stack.
// It only handles isolated *.codebase.guru hosts, never codebase.design.
router.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const zoneDomain = String(env.PUBLISHED_SITES_DOMAIN || 'codebase.guru').toLowerCase();
  const hostname = requestHostname(req);
  if (!hostname.endsWith(`.${zoneDomain}`)) return next();
  res.setHeader('Cache-Control', 'no-store');
  if (!env.PUBLISHED_SITES_ENABLED) return res.status(503).send('Published sites are not enabled');

  const projectId = hostname.slice(0, -(zoneDomain.length + 1));
  if (!PROJECT_ID.test(projectId)) return res.status(404).send('Published site not found');

  const relativePath = sitePath(req.path);
  if (!relativePath) return res.status(400).send('Invalid site path');

  try {
    const { internal } = await import('../../convex/_generated/api.js');
    const domain = await convexQuery(internal.projectDomains.getByHostname, { hostname });
    // Moderation takedown: checked on every request (no cache), so it holds
    // from the moment the mutation commits.
    if (domain?.suspendedAt) {
      return res.status(410).type('html').send(TAKEN_DOWN_PAGE);
    }
    const expectedPrefix = `sites/${projectId}/`;
    if (!domain?.cdnPrefix || !String(domain.cdnPrefix).startsWith(expectedPrefix)) {
      return res.status(404).send('Published site not found');
    }

    res.setHeader('X-Built-With', 'Codebase');
    if (relativePath === SOURCE_MANIFEST_PATH) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.method === 'HEAD') return res.status(200).type('json').end();
      return res.status(200).json(sourceManifest(projectId));
    }

    const key = `${domain.cdnPrefix}/${relativePath}`;
    // An extensionless path is a page: the exact object, then its directory
    // index (a static export's about/index.html), then the SPA app shell.
    const isPagePath = !path.posix.extname(relativePath);
    const object = await loadObject(isPagePath
      ? [key, `${key}/index.html`, `${domain.cdnPrefix}/index.html`]
      : [key]);

    res.setHeader('Content-Type', object.contentType);
    if (/^text\/html\b/i.test(String(object.contentType || ''))) {
      res.setHeader('Link', `</${SOURCE_MANIFEST_PATH}>; rel="describedby"; type="application/json"`);
    }
    // The bucket key is versioned; this stable hostname is not. Revalidate
    // against the current domain binding instead of caching old code forever.
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Content-Security-Policy', "default-src 'self' https: wss: data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:; font-src 'self' https: data:; connect-src 'self' https: wss:; frame-ancestors *; object-src 'none'; base-uri 'self'");
    if (object.etag) res.setHeader('ETag', object.etag);
    if (object.lastModified) res.setHeader('Last-Modified', object.lastModified.toUTCString());
    if (req.method === 'HEAD') return res.status(200).end();
    return res.status(200).send(object.body);
  } catch (error) {
    if (isMissingObject(error)) return res.status(404).send('Published site asset not found');
    log.warn('Published site read failed', { hostname, path: relativePath, error: error.message });
    return res.status(502).send('Published site temporarily unavailable');
  }
});

export default router;
