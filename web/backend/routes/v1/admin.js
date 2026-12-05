/**
 * @openapi
 * /api/v1/admin/dashboard:
 *   get:
 *     summary: Admin dashboard metrics
 *     description: Returns aggregate platform metrics — build success rates, usage stats. Requires admin:* scope.
 *     tags: [Admin]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: query
 *         name: windowDays
 *         schema: { type: integer, default: 7 }
 *         description: Time window for success rate calculation
 *     responses:
 *       200:
 *         description: Dashboard data
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 successRate: { type: object, description: 'Build success rates by model and template' }
 *                 usage: { type: object, properties: { totalTokens: { type: integer }, totalCredits: { type: integer }, buildCount: { type: integer } } }
 *                 windowDays: { type: integer }
 *       403:
 *         description: Admin scope required
 *       500:
 *         description: Internal error
 */
import { Router } from 'express';
import { DASHBOARD_WINDOW_DAYS_DEFAULT } from '../../constants/api.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { convexQuery } from '../../lib/convexClient.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('V1Admin');
const router = Router();
let _internal = null;

async function getInternal() {
  if (!_internal) {
    try {
      _internal = (await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal;
    } catch {
      _internal = null;
    }
  }
  return _internal;
}

router.get('/api/v1/admin/dashboard', requireApiKey({ scopes: ['admin:*'] }), async (req, res) => {
  try {
    const internal = await getInternal();
    if (!internal) {
      return res.status(503).json({ error: 'Failed to load Convex internal API' });
    }

    const windowDays = parseInt(req.query.windowDays) || DASHBOARD_WINDOW_DAYS_DEFAULT;
    const windowMs = windowDays * 24 * 60 * 60 * 1000;

    const [successRate, usage, routing] = await Promise.all([
      convexQuery(internal.usageLog.successRate, { windowMs }).catch(err => {
        log.warn('successRate query failed', { error: err.message });
        return null;
      }),
      convexQuery(internal.usageLog.getPlatformStats, {}).catch(err => {
        log.warn('getPlatformStats query failed', { error: err.message });
        return null;
      }),
      convexQuery(internal.usageLog.routingMetrics, { windowMs }).catch(err => {
        log.warn('routingMetrics query failed', { error: err.message });
        return null;
      }),
    ]);

    res.json({ successRate, usage, routing, windowDays });
  } catch (err) {
    log.error('Admin dashboard failed', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch dashboard' });
  }
});

export default router;
