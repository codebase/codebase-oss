import {
  getAllModels,
  getContextWindow,
  resolveModel,
} from '../providers/registry.js';
import { modelTiersOf } from './scaffoldRegistry.js';

export const AUTO_MODELS = Object.freeze({
  fast: 'q27fp8',
  mid: 'd4f',
  best: 'deepseek-v4-pro',
});

export const D4F_CAPACITY_OVERFLOW_MODELS = Object.freeze([
  AUTO_MODELS.best,
]);

const AUTO_MODEL_PROVIDERS = Object.freeze({
  [AUTO_MODELS.fast]: 'codebase-qwen',
  [AUTO_MODELS.mid]: 'codebase',
  [AUTO_MODELS.best]: 'deepseek',
});

const COMPLEX_SIGNALS = [
  /\b(auth|oauth|payments?|stripe|billing|checkout|subscriptions?)\b/i,
  /\b(database|postgres|convex|redis|backend|api|webhooks?)\b/i,
  /\b(full[\s-]?stack|multi[\s-]?tenant|roles?|permissions?|rbac)\b/i,
  /\b(real[\s-]?time|collaboration|multiplayer|websocket|sync)\b/i,
  /\b(marketplace|social network|e-?commerce|admin portal)\b/i,
];

const HIGH_COMPLEXITY_SIGNALS = [
  /\b(tower[\s-]*defen[sc]e|real[\s-]?time strategy|strategy simulation)\b/i,
];

const VISUAL_SIGNALS = [
  /\b(landing page|dashboard|portfolio|gallery|design|visual|responsive)\b/i,
  /\b(game|3d|three\.?js|animation|canvas|graphics?|sprite)\b/i,
  /\b(polish|beautiful|premium|luxury|brand|mobile)\b/i,
];

const FOLLOW_UP_VISUAL_SIGNALS = [
  /\b(polish|redesign|visual|design|layout|responsive|mobile)\b/i,
  /\b(style|color|theme|typography|spacing|animation|transition)\b/i,
];

const PRESERVE_VISUAL_SIGNALS = [
  /\b(keep|preserve|retain|do not change|don't change)\b.{0,24}\b(existing|current)\b.{0,16}\b(design|layout|style|visuals?)\b/i,
];

const REPAIR_FOLLOW_UP_SIGNALS = [
  /\b(?:no longer|does(?:n't| not)|won't|cannot|can't)\s+(?:build|compile|run|load)\b/i,
  /\b(?:syntax|type|runtime|build|compile|validation)\s+errors?\b/i,
  /\b(?:deliberately|intentionally)\s+(?:given|introduced|added)\b.{0,60}\b(?:broken|errors?|failure)\b/i,
  /\b(?:diagnose|repair|fix)\b.{0,60}\b(?:broken|errors?|fail(?:ure|ed)?)\b/i,
];

const FAST_SIGNALS = [
  /\b(plan|explain|document|readme|tests?|refactor|rename|copy|text)\b/i,
  /\b(fix|debug|repair|update|change|add|remove|adjust)\b/i,
];

export function classifyAutoBuild({ prompt = '', isFollowUp = false, scaffoldId = null } = {}) {
  const text = String(prompt);
  const complexMatches = COMPLEX_SIGNALS.filter((pattern) => pattern.test(text)).length;
  const highComplexityMatch = HIGH_COMPLEXITY_SIGNALS.some((pattern) => pattern.test(text));
  const visualMatches = VISUAL_SIGNALS.filter((pattern) => pattern.test(text)).length;
  const followUpVisualMatches = FOLLOW_UP_VISUAL_SIGNALS.filter((pattern) => pattern.test(text)).length;
  const preservesVisuals = PRESERVE_VISUAL_SIGNALS.some((pattern) => pattern.test(text));
  const repairFollowUp = isFollowUp
    && REPAIR_FOLLOW_UP_SIGNALS.some((pattern) => pattern.test(text));
  const fastMatches = FAST_SIGNALS.filter((pattern) => pattern.test(text)).length;
  const signals = {
    complex: complexMatches,
    highComplexity: highComplexityMatch,
    visual: visualMatches,
    followUpVisual: followUpVisualMatches,
    preservesVisuals,
    repairFollowUp,
    fast: fastMatches,
  };

  // A scaffold may pin a tier for a phase in its manifest (`model`): e.g. a
  // first game build needs dependable early tool use, so the KAPLAY scaffold
  // asks for the in-house visual builder; concrete browser/runtime defects
  // can still escalate through the bounded QA repair ladder after files exist.
  const scaffoldTiers = modelTiersOf(scaffoldId);
  if (!isFollowUp && scaffoldTiers.firstBuild) {
    return {
      tier: scaffoldTiers.firstBuild,
      reason: 'scaffold-first-build',
      signals,
    };
  }
  if (highComplexityMatch || complexMatches >= 2) {
    return {
      tier: 'best',
      reason: isFollowUp ? 'complex-follow-up' : 'initial-complex-build',
      signals,
    };
  }
  if (repairFollowUp) {
    // A scaffold whose repairs are bounded (one typed entry file, platform-
    // owned build) may run them on the fast tier.
    return {
      tier: scaffoldTiers.repair || 'mid',
      reason: scaffoldTiers.repair ? 'scaffold-repair' : 'repair-follow-up',
      signals,
    };
  }
  if (
    (isFollowUp && followUpVisualMatches > 0 && !preservesVisuals)
    || (!isFollowUp && visualMatches > 0)
  ) {
    return {
      tier: 'mid',
      reason: isFollowUp ? 'visual-follow-up' : 'visual-build',
      signals,
    };
  }
  if (isFollowUp) {
    // Typed, server-rendered stacks keep routine follow-ups on the mid tier.
    if (scaffoldTiers.followUp) {
      return {
        tier: scaffoldTiers.followUp,
        reason: 'scaffold-follow-up',
        signals,
      };
    }
    return {
      tier: 'fast',
      reason: 'routine-follow-up',
      signals,
    };
  }
  if (fastMatches > 0) {
    return {
      tier: 'mid',
      reason: 'focused-initial-build',
      signals,
    };
  }
  return {
    tier: 'mid',
    reason: 'general-build',
    signals,
  };
}

function configuredModelIds() {
  return new Set(
    getAllModels({ includeHidden: true })
      .map((model) => model.id),
  );
}

export function getHealthyAutoModelIds({
  availableModelIds = configuredModelIds(),
  isProviderHealthy = () => true,
} = {}) {
  return new Set(
    [...availableModelIds].filter((modelId) => (
      AUTO_MODEL_PROVIDERS[modelId]
      && isProviderHealthy(AUTO_MODEL_PROVIDERS[modelId])
    )),
  );
}

export function selectAutoModel({
  prompt = '',
  isFollowUp = false,
  scaffoldId = null,
  availableModelIds = configuredModelIds(),
} = {}) {
  const classification = classifyAutoBuild({ prompt, isFollowUp, scaffoldId });
  const preferred = AUTO_MODELS[classification.tier];
  const fallbackOrder = classification.tier === 'best'
    ? [AUTO_MODELS.best, AUTO_MODELS.mid, AUTO_MODELS.fast]
    : classification.tier === 'fast'
      ? [AUTO_MODELS.fast, AUTO_MODELS.mid, AUTO_MODELS.best]
      : [AUTO_MODELS.mid, AUTO_MODELS.fast, AUTO_MODELS.best];
  const healthyModel = fallbackOrder.find((modelId) => availableModelIds.has(modelId));
  if (healthyModel) {
    return {
      ...classification,
      preferredModel: preferred,
      selectedModel: healthyModel,
      fellBack: healthyModel !== preferred,
      noHealthyProvider: false,
    };
  }

  // Nothing is healthy. We still have to name a model — the stream layer has
  // its own provider fallback chain and health checks can be wrong (M1) — but
  // the receipt must say this was a blind default, not a routing decision,
  // so operators and telemetry can tell an outage from a preference (H4).
  return {
    ...classification,
    classificationReason: classification.reason,
    reason: 'no-healthy-provider',
    preferredModel: preferred,
    selectedModel: AUTO_MODELS.mid,
    fellBack: true,
    noHealthyProvider: true,
  };
}

export function routeAutoSession(session, {
  prompt = '',
  isFollowUp = false,
  now = Date.now(),
  availableModelIds,
} = {}) {
  if (!session?.autoRouting) return null;

  const previousModel = session.model || null;
  const decision = selectAutoModel({
    prompt,
    isFollowUp,
    scaffoldId: session.scaffoldId,
    availableModelIds,
  });
  const resolved = resolveModel(decision.selectedModel);
  if (!resolved?.model?.id) return null;

  session.model = resolved.model.id;
  session.provider = resolved.provider;
  if (session.conversation) {
    session.conversation.contextWindow = getContextWindow(resolved.model.id);
  }

  const receipt = {
    at: now,
    buildNumber: (session.buildCount || 0) + 1,
    phase: isFollowUp ? 'follow-up' : 'initial',
    previousModel,
    tier: decision.tier,
    model: resolved.model.id,
    provider: resolved.provider,
    preferredModel: decision.preferredModel,
    reason: decision.reason,
    signals: decision.signals,
    fellBack: decision.fellBack,
    ...(decision.noHealthyProvider
      ? { noHealthyProvider: true, classificationReason: decision.classificationReason }
      : {}),
  };
  session.routingReceipts = Array.isArray(session.routingReceipts)
    ? [...session.routingReceipts, receipt].slice(-50)
    : [receipt];
  session.currentRoutingReceipt = receipt;
  session.previousBuildModel = previousModel;
  return receipt;
}

export function rerouteAutoSessionForCapacity(session, receipt, {
  targetModel = AUTO_MODELS.best,
  reason = 'provider-capacity-overflow',
  now = Date.now(),
} = {}) {
  if (!session?.autoRouting || !receipt || receipt.selectedModel !== AUTO_MODELS.mid) {
    return receipt;
  }
  const resolved = resolveModel(targetModel);
  if (!resolved?.model?.id) return receipt;

  const fromModel = receipt.selectedModel;
  session.model = resolved.model.id;
  session.provider = resolved.provider;
  if (session.conversation) {
    session.conversation.contextWindow = getContextWindow(resolved.model.id);
  }
  Object.assign(receipt, {
    model: resolved.model.id,
    provider: resolved.provider,
    selectedModel: resolved.model.id,
    actualModel: resolved.model.id,
    fellBack: true,
    capacityOverflow: {
      at: now,
      reason,
      fromModel,
      toModel: resolved.model.id,
    },
    policyOverrideReason: reason,
  });
  delete receipt.capacityOverflowDenied;
  return receipt;
}

export async function resolveAutoCapacityOverflow({
  session,
  receipt,
  capacityUsed = 0,
  capacityLimit = null,
  targetHealthy = false,
  checkAllowed,
  targetModel,
  targetModels,
  reason = 'provider-capacity-overflow',
  now = Date.now(),
} = {}) {
  const shouldCheck = !!session?.autoRouting
    && receipt?.selectedModel === AUTO_MODELS.mid
    && Number.isInteger(capacityLimit)
    && capacityLimit > 0
    && capacityUsed >= capacityLimit
    && targetHealthy
    && typeof checkAllowed === 'function'
    && typeof session.userId === 'string'
    && session.userId.length > 0;
  if (!shouldCheck) {
    return { receipt, attempted: false, rerouted: false, allowance: null };
  }

  // These checks only decide whether a saturated D4F request may substitute an
  // overflow model. They do not grant build admission: runBuildAccessGates still
  // executes afterward. Inference enforcement intentionally omits project and
  // cooldown state from this substitution decision while retaining model
  // access, credits, daily caps, suspension, and circuit breakers.
  const configuredTargets = Array.isArray(targetModels) && targetModels.length
    ? targetModels
    : targetModel
      ? [targetModel]
      : D4F_CAPACITY_OVERFLOW_MODELS;
  const orderedTargets = [...new Set(
    configuredTargets
      .map((modelId) => String(modelId || '').trim())
      .filter(Boolean),
  )];
  const attempts = [];
  let lastAllowance = null;
  for (const candidateModel of orderedTargets) {
    const allowance = await checkAllowed(session.userId, candidateModel, {
      usageKind: 'inference',
    });
    lastAllowance = allowance;
    attempts.push({
      model: candidateModel,
      allowed: allowance?.allowed === true,
      reason: allowance?.reason || null,
    });
    if (allowance?.allowed) {
      const reroutedReceipt = rerouteAutoSessionForCapacity(session, receipt, {
        targetModel: candidateModel,
        reason,
        now,
      });
      if (reroutedReceipt.capacityOverflow) {
        reroutedReceipt.capacityOverflow.attempts = attempts;
      }
      return {
        receipt: reroutedReceipt,
        attempted: true,
        rerouted: true,
        allowance,
        attempts,
      };
    }
  }

  const lastAttempt = attempts.at(-1);
  receipt.capacityOverflowDenied = {
    at: now,
    reason: lastAttempt?.reason || 'overflow-model-not-allowed',
    fromModel: AUTO_MODELS.mid,
    requestedModel: lastAttempt?.model || targetModel || AUTO_MODELS.best,
    attempts,
  };
  return {
    receipt,
    attempted: true,
    rerouted: false,
    allowance: lastAllowance,
    attempts,
  };
}

export function receiptForExplicitModel(session, {
  isFollowUp = false,
  now = Date.now(),
} = {}) {
  if (!session || session.autoRouting) return null;
  const model = String(session.model || '').trim();
  const provider = String(session.provider || '').trim();
  if (!model || !provider) return null;

  const receipt = {
    at: now,
    buildNumber: (session.buildCount || 0) + 1,
    phase: isFollowUp ? 'follow-up' : 'initial',
    previousModel: session.previousBuildModel || null,
    tier: null,
    model,
    provider,
    preferredModel: model,
    reason: 'explicit-model-choice',
    signals: {},
    fellBack: false,
    routerMode: 'off',
    canaryEnrolled: false,
    deterministicModel: model,
    deterministicReason: 'explicit-model-choice',
    selectedModel: model,
    actualModel: model,
    semanticRecommendation: {
      status: 'skipped',
      reason: 'explicit-model-choice',
    },
    recommendedModel: null,
    recommendationPolicyReason: null,
    policyOverrideReason: 'explicit-model-choice',
  };
  session.routingReceipts = Array.isArray(session.routingReceipts)
    ? [...session.routingReceipts, receipt].slice(-50)
    : [receipt];
  session.currentRoutingReceipt = receipt;
  session.previousBuildModel = model;
  return receipt;
}
