import { Router, text } from 'express';
import { convexMutation, convexQuery, convexQueryAs } from '../lib/convexClient.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { clientIp } from '../lib/clientIp.js';
import { requireAuthOrSession } from './oauth.js';
import { createLogger } from '../lib/logger.js';

const router = Router();
const log = createLogger('PublishedAnalytics');

let _generated = null;
async function loadGenerated() {
  if (!_generated) {
    try {
      _generated = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
    } catch { /* codegen not run */ }
  }
  return _generated;
}
async function getApi() {
  return (await loadGenerated())?.api || null;
}
// recordPageView is internal: this collector is its only writer.
async function getInternal() {
  return (await loadGenerated())?.internal || null;
}

function getUserId(req) {
  return req.auth?.sub || req.session?.userId || req.user?.id || null;
}

function parseBody(req) {
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return req.body && typeof req.body === 'object' ? req.body : {};
}

function normalizePath(value) {
  const raw = typeof value === 'string' ? value : '/';
  const path = raw.startsWith('/') ? raw : `/${raw}`;
  return path.slice(0, 200);
}

function referrerHost(value) {
  if (!value || typeof value !== 'string') return 'direct';
  try {
    const url = new URL(value);
    return url.hostname.slice(0, 120) || 'direct';
  } catch {
    return 'direct';
  }
}

function browserFromUa(ua = '') {
  const value = String(ua).toLowerCase();
  if (value.includes('edg/')) return 'edge';
  if (value.includes('chrome/') || value.includes('crios/')) return 'chrome';
  if (value.includes('firefox/') || value.includes('fxios/')) return 'firefox';
  if (value.includes('safari/')) return 'safari';
  return 'unknown';
}

function deviceFrom(req, body) {
  const supplied = body.deviceType;
  if (['desktop', 'tablet', 'mobile', 'unknown'].includes(supplied)) return supplied;
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  if (/ipad|tablet/.test(ua)) return 'tablet';
  if (/mobile|iphone|android/.test(ua)) return 'mobile';
  return 'desktop';
}

// Each route also answers without /api: codebase.design/api/* reaches Express
// with the prefix stripped by the edge.
router.post(
  ['/api/published-analytics/pageview', '/published-analytics/pageview'],
  text({ type: 'text/plain', limit: '16kb' }),
  // One bucket per visitor IP whatever their plan: the shape is
  // {capacity, refillPerSec} — the previous {max, windowMs} left the bucket
  // with no capacity, so every pageview was refused with a 429.
  rateLimit({
    family: 'published-analytics',
    identifier: (req) => ({ key: `ip:${clientIp(req)}`, tier: 'anon' }),
    limits: { anon: { capacity: 240, refillPerSec: 240 / 60 } },
  }),
  async (req, res) => {
    const body = parseBody(req);
    const projectId = typeof body.projectId === 'string' ? body.projectId.slice(0, 120) : '';
    if (!projectId) return res.status(400).json({ error: 'projectId is required' });

    try {
      const internal = await getInternal();
      if (!internal) return res.status(503).json({ error: 'Analytics service unavailable' });
      const result = await convexMutation(internal.publishedAnalytics.recordPageView, {
        projectId,
        path: normalizePath(body.path),
        referrerHost: referrerHost(body.referrer || req.headers.referer),
        deviceType: deviceFrom(req, body),
        browser: browserFromUa(req.headers['user-agent']),
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.status(result?.tracked ? 202 : 404).json(result || { tracked: false });
    } catch (err) {
      log.warn('Pageview collection failed', { error: err.message });
      return res.status(500).json({ error: 'Failed to record pageview' });
    }
  },
);

router.get(['/api/published-analytics/:projectId/summary', '/published-analytics/:projectId/summary'], requireAuthOrSession, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const api = await getApi();
    if (!api) return res.status(503).json({ error: 'Analytics service unavailable' });
    const windowDays = Number(req.query.windowDays || 30);
    // summaryForProject binds to the verified token subject, so the admin-key
    // call must carry this authenticated user's identity — convexQueryAs stamps
    // it onto the request rather than passing an unverified userId argument.
    const summary = await convexQueryAs(userId, api.publishedAnalytics.summaryForProject, {
      projectId: req.params.projectId,
      windowDays: Number.isFinite(windowDays) ? windowDays : 30,
    });
    if (!summary) return res.status(404).json({ error: 'Project not found' });
    res.setHeader('Cache-Control', 'private, max-age=60');
    return res.json({ summary });
  } catch (err) {
    log.warn('Analytics summary failed', { error: err.message });
    return res.status(500).json({ error: 'Failed to load analytics summary' });
  }
});

export default router;
