/**
 * GET /api/v1/account/activity — the signed-in user's activity feed
 * (builds, deploys, API key lifecycle) for the settings Activity panel.
 *
 * Session-cookie or API-key authenticated like the other settings-facing
 * v1 surfaces; identity always comes from the resolved auth context, never
 * from the request, so one user can never read another's feed.
 */
import { Router } from 'express';
import { requireAuthOrSession } from '../oauth.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { convexQuery } from '../../lib/convexClient.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('V1AccountActivity');
const router = Router();

let _api = null;
async function getApi() {
  if (!_api) {
    try { _api = (await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; } catch { /* not generated yet */ }
  }
  return _api;
}

function requireAccountAuth() {
  return (req, res, next) => {
    if (req.headers['x-api-key'] || req.headers.authorization) {
      return requireApiKey({ scopes: ['billing:read'] })(req, res, next);
    }
    return requireAuthOrSession(req, res, () => {
      req.userId = req.auth?.sub || req.session?.userId || req.user?.id || null;
      if (!req.userId) return res.status(401).json({ error: 'Authentication required' });
      next();
    });
  };
}

/**
 * @openapi
 * /api/v1/account/activity:
 *   get:
 *     summary: Account activity feed
 *     description: >-
 *       Reverse-chronological feed of the authenticated account's builds,
 *       deploys, and API key lifecycle events. Identity always comes from
 *       the auth context.
 *     tags: [Account]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 50, maximum: 200 }
 *     responses:
 *       200:
 *         description: Activity events
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 events:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       type: { type: string, enum: [build, deploy, apikey] }
 *                       at: { type: number }
 *                       summary: { type: string }
 *                       detail: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
router.get('/api/v1/account/activity', requireAccountAuth(), async (req, res) => {
  const api = await getApi();
  if (!api?.accountActivity?.forUser) {
    return res.status(503).json({ error: 'activity unavailable' });
  }
  const limit = Math.min(Number(req.query.limit) || 50, 200);
  try {
    const result = await convexQuery(api.accountActivity.forUser, {
      externalId: String(req.userId),
      limit,
    });
    return res.json(result);
  } catch (err) {
    log.error('activity query failed', { error: err?.message });
    return res.status(503).json({ error: 'activity unavailable' });
  }
});

export default router;
