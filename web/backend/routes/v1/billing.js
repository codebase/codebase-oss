/**
 * @openapi
 * /api/v1/billing/portal:
 *   post:
 *     summary: Open Stripe customer portal
 *     description: Returns a URL to the Stripe customer portal for subscription management.
 *     tags: [Billing]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Portal URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 url: { type: string, format: uri }
 *       400:
 *         description: No Stripe customer found
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing billing:write scope
 *       500:
 *         description: Internal server error
 *
 * /api/v1/billing/checkout:
 *   post:
 *     summary: Create a Stripe checkout session
 *     tags: [Billing]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [planId]
 *             properties:
 *               planId: { type: string, enum: [starter, builder, pro, teams] }
 *               billingCycle: { type: string, enum: [monthly, annual], default: monthly }
 *     responses:
 *       200:
 *         description: Checkout session URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 url: { type: string, format: uri }
 *                 sessionId: { type: string }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing billing:write scope
 *       500:
 *         description: Internal server error
 *
 * /api/v1/cost-estimate:
 *   post:
 *     summary: Estimate build cost
 *     description: Returns estimated credit cost before triggering a build.
 *     tags: [Billing]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               model: { type: string }
 *               prompt: { type: string }
 *     responses:
 *       200:
 *         description: Cost estimate
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 estimatedCredits: { type: number }
 *                 model: { type: string }
 *                 inputTokens: { type: integer }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing billing:read scope
 *       500:
 *         description: Internal server error
 */
import { Router } from 'express';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { createLogger } from '../../lib/logger.js';
import { convexQuery } from '../../lib/convexClient.js';
import { requireAuthOrSession } from '../oauth.js';
import { validateCheckoutRequest } from '../../services/billingPlans.js';

const log = createLogger('V1Billing');
const router = Router();

function requireBillingReadOrSession(req, res, next) {
  const header = String(req.headers.authorization || '');
  if (header.startsWith('cb_') || header.startsWith('Bearer cb_')) {
    return requireApiKey({ scopes: ['billing:read'] })(req, res, next);
  }
  return requireAuthOrSession(req, res, next);
}

async function loadModelPricing(modelId) {
  const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  if (!mod?.api?.modelPricing) return null;
  return await convexQuery(mod.api.modelPricing.get, { modelId }).catch(() => null);
}

async function loadCheapestModel() {
  const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  if (!mod?.api?.modelPricing) return null;
  const all = await convexQuery(mod.api.modelPricing.list, {}).catch(() => null);
  if (!Array.isArray(all)) return null;
  return [...all]
    .filter((m) => !m.isFree && typeof m.inputCostPerMtok === 'number')
    .sort((a, b) => (a.inputCostPerMtok + a.outputCostPerMtok) - (b.inputCostPerMtok + b.outputCostPerMtok))[0] || null;
}

// Opening the portal or a checkout moves money: it takes billing:write, not
// the read scope that reports balances.
router.post('/api/v1/billing/portal', requireApiKey({ scopes: ['billing:write'] }), async (req, res) => {
  try {
    // The portal takes a Stripe customer id. Passing our user id returned a
    // Stripe 400 for every real customer (launch T1.8).
    const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
    if (!mod?.internal?.users) {
      return res.status(503).json({ error: 'Billing system unavailable' });
    }
    const user = await convexQuery(mod.internal.users.getByExternalIdInternal, { externalId: req.userId });
    if (!user?.stripeCustomerId) {
      return res.status(400).json({ error: 'No billing account found. Subscribe to a paid plan first.' });
    }
    const { createPortalSession } = await import('../../services/stripeService.js');
    const result = await createPortalSession(user.stripeCustomerId);
    res.json(result);
  } catch (err) {
    log.error('Portal session failed', { error: err.message });
    res.status(500).json({ error: 'Failed to create billing portal session' });
  }
});

router.post('/api/v1/billing/checkout', requireApiKey({ scopes: ['billing:write'] }), async (req, res) => {
  const checkout = validateCheckoutRequest(req.body || {});
  if (checkout.error) return res.status(400).json({ error: checkout.error });
  try {
    const { createCheckoutSession } = await import('../../services/stripeService.js');
    const result = await createCheckoutSession(req.userId, null, checkout.planId, checkout.billingCycle);
    res.json(result);
  } catch (err) {
    if (err?.code === 'active_subscription_exists') {
      return res.status(409).json({
        error: 'active_subscription_exists',
        message: 'You already have a subscription. Manage or change it from Settings.',
      });
    }
    log.error('Checkout failed', { error: err.message });
    res.status(500).json({ error: 'Failed to create checkout session' });
  }
});

router.post('/api/v1/cost-estimate', requireBillingReadOrSession, async (req, res) => {
  try {
    const { estimateBuildCost } = await import('../../services/costEstimator.js');
    const { model, prompt, conversationHistory, attachedSkills, projectFileCount, systemPromptTokens } = req.body || {};
    if (!prompt || typeof prompt !== 'string') return res.status(400).json({ error: 'prompt is required' });
    if (!model || typeof model !== 'string') return res.status(400).json({ error: 'model is required' });

    const pricing = await loadModelPricing(model);
    if (!pricing) return res.status(404).json({ error: `Unknown model ${model}` });

    const estimate = estimateBuildCost({
      model,
      prompt,
      pricing,
      conversationHistory,
      attachedSkills,
      projectFileCount,
      systemPromptTokens,
    });
    const cheapest = await loadCheapestModel();
    let cheaperAlternative = null;
    if (cheapest && cheapest.modelId !== model) {
      const altEstimate = estimateBuildCost({ model: cheapest.modelId, prompt, pricing: cheapest, conversationHistory, attachedSkills, projectFileCount, systemPromptTokens });
      if (altEstimate.estimatedCredits.mid < estimate.estimatedCredits.mid) {
        cheaperAlternative = {
          model: cheapest.modelId,
          estimatedCredits: altEstimate.estimatedCredits,
          estimatedCost: altEstimate.estimatedCost,
          savingsCredits: estimate.estimatedCredits.mid - altEstimate.estimatedCredits.mid,
        };
      }
    }
    res.json({ ...estimate, cheaperAlternative });
  } catch (err) {
    log.warn('v1.cost_estimate failed', { error: err.message });
    res.status(500).json({ error: 'Estimation failed' });
  }
});

export default router;
