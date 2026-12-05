/**
 * @openapi
 * /api/v1/models:
 *   get:
 *     summary: List available AI models
 *     description: Returns all registered LLM models grouped by provider, including availability.
 *     tags: [Platform]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Model list
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 models:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string }
 *                       name: { type: string }
 *                       provider: { type: string }
 *                       available: { type: boolean }
 *                 groupedModels: { type: object }
 *                 defaultModel: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       500:
 *         description: Internal server error
 *
 * /api/v1/providers:
 *   get:
 *     summary: List registered LLM providers
 *     tags: [Platform]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Provider list
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 providers:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string }
 *                       name: { type: string }
 *                       available: { type: boolean }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       500:
 *         description: Internal server error
 */
import { Router } from 'express';
import { getAllModels, getAllModelsGrouped, listProviders, DEFAULT_MODEL } from '../../providers/registry.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { convexQuery } from '../../lib/convexClient.js';
import { createLogger } from '../../lib/logger.js';
import { x402Config } from '../../middleware/x402Gate.js';
import { mergeModelUsage, modelUsageCache, x402Facts } from '../../lib/modelUsage.js';

const router = Router();
const log = createLogger('V1Models');
const USAGE_WINDOW_DAYS = 90;

router.get('/api/v1/models', requireApiKey(), (_req, res) => {
  const models = getAllModels({ includeUnavailable: true });
  const groupedModels = getAllModelsGrouped();
  res.json({ models, groupedModels, defaultModel: DEFAULT_MODEL });
});

/**
 * @openapi
 * /api/v1/models/usage:
 *   get:
 *     summary: Measured credits per build for the curated models
 *     description: Public. For each model a visitor can pick, the retail rate, its rate relative to Codebase Auto, and the credits charged per successful build over the last 90 days (p25, median, p75, p90). Models without builds carry an estimate flagged `estimated`. Cached for five minutes.
 *     tags: [Platform]
 *     responses:
 *       200:
 *         description: Curated models with measured or estimated credits per build
 */
async function loadModelUsage() {
  const models = getAllModels({ includeUnavailable: true });
  let complete = true;
  const read = async (name, run) => {
    try {
      return await run();
    } catch (err) {
      complete = false;
      log.warn('v1.models_usage source failed', { source: name, error: err?.message });
      return null;
    }
  };
  const [stats, retail] = await Promise.all([
    read('stats', async () => {
      const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'));
      return convexQuery(mod.api.modelUsageStats.perModel, { days: USAGE_WINDOW_DAYS });
    }),
    read('retail', async () => {
      const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'));
      return convexQuery(mod.api.modelRetailPricing.list, {});
    }),
  ]);
  if (!stats || !retail) complete = false;
  const payload = mergeModelUsage({ models, retail, stats, x402: x402Facts(x402Config()) });
  return { payload, complete };
}

router.get('/api/v1/models/usage', async (_req, res) => {
  try {
    const payload = await modelUsageCache.get(loadModelUsage);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(payload);
  } catch (err) {
    log.warn('v1.models_usage failed', { error: err?.message });
    res.status(500).json({ error: 'Failed to load model usage' });
  }
});

router.get('/api/v1/providers', requireApiKey(), (_req, res) => {
  res.json({ providers: listProviders() });
});

export default router;
