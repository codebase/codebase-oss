/**
 * Cost Estimate API (Q-10) — pre-build credit/cost estimate.
 *
 * POST /api/cost-estimate  { prompt, model, conversationHistory?, attachedSkills?, projectFileCount? }
 *
 * Fetches the pricing row for the selected model from Convex, runs the
 * pure costEstimator, and returns a low/mid/high range. Includes a
 * "cheaperAlternative" section pointing the user at the cheapest
 * non-free model so the UI can render the "Switch to cheaper model"
 * nudge without a second round-trip.
 */
import { Router } from 'express';
import { estimateBuildCost } from '../services/costEstimator.js';
import { convexQuery } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();
const log = createLogger('CostEstimate');

// No router-level express.json: app.js already parses every non-webhook path.
// A global parser here re-parsed the Stripe webhook body (this router mounts at
// root, before billing) and broke signature verification. Rely on app.js.

async function loadModelPricing(modelId) {
  // Literal specifier so test harnesses can vi.mock this dynamic import.
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  if (!mod?.api?.modelPricing) return null;
  const row = await convexQuery(mod.api.modelPricing.get, { modelId }).catch(() => null);
  return row || null;
}

async function loadCheapestModel() {
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  if (!mod?.api?.modelPricing) return null;
  const all = await convexQuery(mod.api.modelPricing.list, {}).catch(() => null);
  if (!Array.isArray(all) || all.length === 0) return null;
  const cheapest = [...all]
    .filter((m) => !m.isFree && typeof m.inputCostPerMtok === 'number')
    .sort((a, b) => (a.inputCostPerMtok + a.outputCostPerMtok) - (b.inputCostPerMtok + b.outputCostPerMtok))[0];
  return cheapest || null;
}

router.post(['/api/cost-estimate', '/cost-estimate'], rateLimit({ family: 'cost-estimate' }), async (req, res) => {
  const {
    prompt,
    model,
    conversationHistory,
    attachedSkills,
    projectFileCount,
    systemPromptTokens,
  } = req.body || {};

  if (!prompt || typeof prompt !== 'string') {
    return res.status(400).json({ error: 'prompt is required' });
  }
  if (!model || typeof model !== 'string') {
    return res.status(400).json({ error: 'model is required' });
  }

  try {
    const pricing = await loadModelPricing(model);
    if (!pricing) {
      return res.status(404).json({
        error: `Unknown model ${model}`,
        hint: 'Check the modelPricing table for a list of registered models.',
      });
    }

    const estimate = estimateBuildCost({
      prompt,
      model,
      pricing,
      conversationHistory,
      attachedSkills,
      projectFileCount,
      systemPromptTokens,
    });

    // Suggest a cheaper model if the selected one is not already the cheapest.
    let cheaperAlternative = null;
    const cheapest = await loadCheapestModel();
    if (cheapest && cheapest.modelId !== model) {
      const altEstimate = estimateBuildCost({
        prompt,
        model: cheapest.modelId,
        pricing: cheapest,
        conversationHistory,
        attachedSkills,
        projectFileCount,
        systemPromptTokens,
      });
      if (altEstimate.estimatedCredits.mid < estimate.estimatedCredits.mid) {
        cheaperAlternative = {
          model: cheapest.modelId,
          estimatedCredits: altEstimate.estimatedCredits,
          estimatedCost: altEstimate.estimatedCost,
          savingsCredits: estimate.estimatedCredits.mid - altEstimate.estimatedCredits.mid,
        };
      }
    }

    return res.json({ ...estimate, cheaperAlternative });
  } catch (err) {
    log.warn('cost estimate failed', { error: err.message });
    return res.status(500).json({ error: err.message });
  }
});

export default router;
