/**
 * @openapi
 * /api/v1/credits/balance:
 *   get:
 *     summary: Get credit balance
 *     description: Returns the current credit balance and plan info for the authenticated user.
 *     tags: [Credits]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Balance info
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 plan: { type: string }
 *                 monthlyCredits: { type: integer }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing billing:read scope
 *       500:
 *         description: Internal server error
 *
 * /api/v1/credits/usage:
 *   get:
 *     summary: Get credit usage history
 *     tags: [Credits]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 50, maximum: 200 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, default: 0 }
 *     responses:
 *       200:
 *         description: Paginated usage rows
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 usage: { type: array, items: { type: object } }
 *                 limit: { type: integer }
 *                 offset: { type: integer }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing billing:read scope
 *       500:
 *         description: Internal server error
 *
 * /api/v1/credits/plans:
 *   get:
 *     summary: List available plans
 *     tags: [Credits]
 *     security: []
 *     responses:
 *       200:
 *         description: Plan list
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 plans: { type: array, items: { type: object } }
 *       500:
 *         description: Internal server error
 */
import { Router } from 'express';
import { PAGE_LIMIT_DEFAULT, CREDITS_LIMIT_MAX } from '../../constants/api.js';
import { getBalance, getUsageHistory } from '../../services/creditService.js';
import { convexQuery } from '../../lib/convexClient.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('V1Credits');

const router = Router();

router.get('/api/v1/credits/balance', requireApiKey({ anyScopes: ['credits', 'billing:read'] }), async (req, res) => {
  try {
    const balance = await getBalance(req.userId);
    res.json(balance);
  } catch (err) {
    log.warn('v1.credits_balance failed', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch balance' });
  }
});

router.get('/api/v1/credits/usage', requireApiKey({ anyScopes: ['credits', 'billing:read'] }), async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || PAGE_LIMIT_DEFAULT, CREDITS_LIMIT_MAX);
  const offset = parseInt(req.query.offset) || 0;
  try {
    const rows = await getUsageHistory(req.userId, { limit, offset });
    res.json({ usage: rows, limit, offset });
  } catch (err) {
    log.warn('v1.credits_usage failed', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch usage' });
  }
});

router.get('/api/v1/credits/plans', async (_req, res) => {
  try {
    const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
    if (mod) {
      const plans = await convexQuery(mod.api.plans.list, {});
      if (plans?.length > 0) {
        return res.json({
          plans: plans.map(p => ({
            plan_id: p.planId, name: p.name, price_cents: p.priceCents,
            monthly_credits: p.monthlyCredits,
          })),
        });
      }
    }
  } catch { /* fall through */ }
  res.json({ plans: [] });
});

export default router;
