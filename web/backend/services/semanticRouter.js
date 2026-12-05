import { createHash } from 'node:crypto';

import { env, flag } from '../lib/env.js';
import { getContextWindow, resolveModel } from '../providers/registry.js';

export const SEMANTIC_ROUTER_MODELS = Object.freeze([
  'q27fp8',
  'd4f',
  'deepseek-v4-pro',
]);
export const SEMANTIC_ROUTER_TEXT_MAX_BYTES = 800;

const COMPACTION_MARKER = ' ... ';

const ALLOWED_MODELS = new Set(SEMANTIC_ROUTER_MODELS);
const DECISION_MODELS = Object.freeze({
  default: 'q27fp8',
  routine_coding: 'q27fp8',
  routine_follow_up: 'q27fp8',
  planning: 'q27fp8',
  visual_build: 'd4f',
  complete_build: 'd4f',
  premium_coding: 'deepseek-v4-pro',
  complex_architecture: 'deepseek-v4-pro',
  repeated_repair_failure: 'deepseek-v4-pro',
});
const ALLOWED_DECISIONS = new Set(Object.keys(DECISION_MODELS));

function configuredMode() {
  if (env.SEMANTIC_ROUTER_MODE) return env.SEMANTIC_ROUTER_MODE;
  return flag('SEMANTIC_ROUTER_SHADOW_ENABLED') ? 'shadow' : 'off';
}

function configuredUrl() {
  return env.SEMANTIC_ROUTER_URL || env.SEMANTIC_ROUTER_CONTROL_URL;
}

function configuredTimeout() {
  if (configuredMode() === 'shadow') {
    return env.SEMANTIC_ROUTER_SHADOW_TIMEOUT_MS
      || env.SEMANTIC_ROUTER_TIMEOUT_MS
      || 1_500;
  }
  return env.SEMANTIC_ROUTER_TIMEOUT_MS || 1_500;
}

function normalizedConfidence(value) {
  const confidence = Number(value);
  return Number.isFinite(confidence) && confidence >= 0 && confidence <= 1
    ? confidence
    : null;
}

function responseConfidence(body) {
  const direct = normalizedConfidence(body?.confidence);
  if (direct !== null) return direct;

  const usedSignals = body?.decision_result?.used_signals;
  if (!usedSignals || typeof usedSignals !== 'object') return 0;
  const confidences = Object.keys(usedSignals)
    .map((signal) => signal === 'keywords' ? 'keyword' : signal)
    .map((signal) => normalizedConfidence(body?.metrics?.[signal]?.confidence))
    .filter((confidence) => confidence !== null);
  return confidences.length ? Math.max(...confidences) : 0;
}

function timeoutSignal(timeoutMs) {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(timeoutMs);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), timeoutMs).unref?.();
  return controller.signal;
}

function utf8Prefix(value, maxBytes) {
  let result = '';
  let bytes = 0;
  for (const character of value) {
    const characterBytes = Buffer.byteLength(character, 'utf8');
    if (bytes + characterBytes > maxBytes) break;
    result += character;
    bytes += characterBytes;
  }
  return result;
}

function utf8Suffix(value, maxBytes) {
  let result = '';
  let bytes = 0;
  const characters = Array.from(value);
  for (let index = characters.length - 1; index >= 0; index -= 1) {
    const character = characters[index];
    const characterBytes = Buffer.byteLength(character, 'utf8');
    if (bytes + characterBytes > maxBytes) break;
    result = character + result;
    bytes += characterBytes;
  }
  return result;
}

export function compactSemanticRouterText(
  prompt,
  maxBytes = SEMANTIC_ROUTER_TEXT_MAX_BYTES,
) {
  const normalized = String(prompt || '').replace(/\s+/g, ' ').trim();
  const byteBudget = Math.max(0, Math.floor(Number(maxBytes) || 0));
  const sourceInputBytes = Buffer.byteLength(normalized, 'utf8');
  if (sourceInputBytes <= byteBudget) {
    return { text: normalized, inputBytes: sourceInputBytes, sourceInputBytes, inputTruncated: false };
  }

  const markerBytes = Buffer.byteLength(COMPACTION_MARKER, 'utf8');
  if (byteBudget <= markerBytes) {
    const text = utf8Prefix(normalized, byteBudget);
    return {
      text,
      inputBytes: Buffer.byteLength(text, 'utf8'),
      sourceInputBytes,
      inputTruncated: true,
    };
  }
  const contentBudget = byteBudget - markerBytes;
  const headBudget = Math.ceil(contentBudget * 0.7);
  const tailBudget = contentBudget - headBudget;
  const text = `${utf8Prefix(normalized, headBudget)}${COMPACTION_MARKER}${utf8Suffix(normalized, tailBudget)}`;
  return {
    text,
    inputBytes: Buffer.byteLength(text, 'utf8'),
    sourceInputBytes,
    inputTruncated: true,
  };
}

export function isSemanticRouterCanary(sessionId, percent = env.SEMANTIC_ROUTER_CANARY_PERCENT) {
  const boundedPercent = Math.max(0, Math.min(100, Number(percent) || 0));
  if (boundedPercent === 0) return false;
  if (boundedPercent === 100) return true;
  const bucket = createHash('sha256')
    .update(String(sessionId || 'missing-session'))
    .digest()
    .readUInt32BE(0) % 10_000;
  return bucket < Math.round(boundedPercent * 100);
}

/**
 * Ask Semantic Router for a recommendation. This function never throws into
 * build admission and never sends model traffic or provider credentials.
 */
export async function recommendModel({
  prompt,
  scaffold,
  phase,
  previousModel,
  qaFailures = 0,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  routerUrl = configuredUrl(),
  timeoutMs = configuredTimeout(),
} = {}) {
  const startedAt = now();
  const routerInput = compactSemanticRouterText(prompt);
  if (!routerUrl) {
    return {
      status: 'error',
      error: 'semantic-router-url-missing',
      latencyMs: 0,
      inputBytes: routerInput.inputBytes,
      sourceInputBytes: routerInput.sourceInputBytes,
      inputTruncated: routerInput.inputTruncated,
    };
  }

  try {
    const response = await fetchImpl(
      `${routerUrl.replace(/\/+$/, '')}/api/v1/eval`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: routerInput.text,
          context: {
            scaffold: scaffold || null,
            phase: phase || 'initial',
            previousModel: previousModel || null,
            qaFailures: Math.max(0, Number(qaFailures) || 0),
          },
        }),
        signal: timeoutSignal(timeoutMs),
      },
    );
    if (!response.ok) {
      throw new Error(`semantic router returned HTTP ${response.status}`);
    }

    const body = await response.json();
    const decision = String(body.decision || body.routing_decision || 'default');
    const hasRouterRecommendation = Boolean(
      body.model
      || body.recommended_models?.[0]
      || body.decision
      || body.routing_decision,
    );
    let model = body.model || body.recommended_models?.[0] || DECISION_MODELS[decision];
    let normalizedDecision = decision;
    let confidence = responseConfidence(body);
    if (
      !hasRouterRecommendation
      || !ALLOWED_DECISIONS.has(decision)
      || !ALLOWED_MODELS.has(model)
    ) {
      return {
        status: 'error',
        error: 'semantic-router-invalid-recommendation',
        decision,
        latencyMs: Math.max(0, now() - startedAt),
        inputBytes: routerInput.inputBytes,
        sourceInputBytes: routerInput.sourceInputBytes,
        inputTruncated: routerInput.inputTruncated,
      };
    }

    // Semantic Router classifies prompt intent. Codebase owns build-state
    // policy because v0.3 does not consume the context object.
    if (Math.max(0, Number(qaFailures) || 0) >= 2) {
      model = 'deepseek-v4-pro';
      normalizedDecision = 'repeated_repair_failure';
      confidence = 1;
    } else if (phase === 'follow-up' && model !== 'deepseek-v4-pro') {
      model = 'q27fp8';
      normalizedDecision = 'routine_follow_up';
      confidence = 1;
    }

    return {
      status: 'ok',
      model,
      decision: normalizedDecision,
      confidence,
      routerVersion: String(
        body.routerVersion
        || body.router_version
        || env.SEMANTIC_ROUTER_VERSION
        || 'unknown',
      ),
      latencyMs: Math.max(0, now() - startedAt),
      inputBytes: routerInput.inputBytes,
      sourceInputBytes: routerInput.sourceInputBytes,
      inputTruncated: routerInput.inputTruncated,
    };
  } catch (error) {
    return {
      status: 'error',
      latencyMs: Math.max(0, now() - startedAt),
      inputBytes: routerInput.inputBytes,
      sourceInputBytes: routerInput.sourceInputBytes,
      inputTruncated: routerInput.inputTruncated,
      error: error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? 'semantic-router-timeout'
        : String(error?.message || error),
    };
  }
}

function applyModel(session, modelId) {
  const resolved = resolveModel(modelId);
  if (!resolved?.model?.id) return null;
  session.model = resolved.model.id;
  session.provider = resolved.provider;
  if (session.conversation) {
    session.conversation.contextWindow = getContextWindow(resolved.model.id);
  }
  return resolved;
}

/**
 * Apply Codebase policy to a recommendation and update an existing
 * deterministic receipt. Policy hooks are injected to keep this unit-testable.
 */
export async function resolveSemanticRecommendation({
  session,
  deterministicReceipt,
  prompt,
  isFollowUp = false,
  qaFailures = 0,
  mode = configuredMode(),
  canaryPercent = env.SEMANTIC_ROUTER_CANARY_PERCENT,
  minConfidence = env.SEMANTIC_ROUTER_MIN_CONFIDENCE,
  recommendModelFn = recommendModel,
  checkPremiumAllowed = async () => ({ allowed: true }),
  isProviderHealthy = () => true,
} = {}) {
  if (!deterministicReceipt || !session?.autoRouting) return deterministicReceipt;

  const normalizedMode = ['off', 'shadow', 'canary', 'active'].includes(mode)
    ? mode
    : 'off';
  const enrolled = normalizedMode === 'active'
    || (normalizedMode === 'canary' && isSemanticRouterCanary(session.sessionId, canaryPercent));
  Object.assign(deterministicReceipt, {
    routerMode: normalizedMode,
    canaryEnrolled: enrolled,
    deterministicModel: deterministicReceipt.model,
    deterministicReason: deterministicReceipt.reason,
    selectedModel: deterministicReceipt.model,
    actualModel: deterministicReceipt.model,
  });
  if (normalizedMode === 'off') return deterministicReceipt;

  const recommendation = await recommendModelFn({
    prompt,
    scaffold: session.scaffoldId,
    phase: isFollowUp ? 'follow-up' : 'initial',
    previousModel: session.previousBuildModel || deterministicReceipt.previousModel || null,
    qaFailures,
  });
  deterministicReceipt.semanticRecommendation = recommendation;
  if (recommendation.status !== 'ok') {
    deterministicReceipt.policyOverrideReason = 'router-error';
    return deterministicReceipt;
  }

  deterministicReceipt.recommendedModel = recommendation.model;
  const recommendationConfidence = normalizedConfidence(recommendation.confidence);
  const lowConfidence = recommendationConfidence === null
    || recommendationConfidence < minConfidence;
  deterministicReceipt.recommendationPolicyReason = lowConfidence
    ? 'low-confidence'
    : null;
  if (!enrolled) {
    deterministicReceipt.policyOverrideReason = 'shadow-only';
    return deterministicReceipt;
  }
  if (lowConfidence) {
    deterministicReceipt.policyOverrideReason = 'low-confidence';
    return deterministicReceipt;
  }

  // Every model this function applies — sticky or recommended — passes the
  // same admission gate. The sticky path used to skip it, so a session that
  // had once run Pro kept Pro after its premium allowance ran out, and kept
  // routing to a provider the health checker had already marked down (H3).
  const admit = async (modelId) => {
    const resolved = resolveModel(modelId);
    if (!resolved?.model?.id) return { rejected: 'model-unavailable' };
    if (!isProviderHealthy(resolved.provider)) return { rejected: 'provider-unhealthy' };
    if (modelId === 'deepseek-v4-pro') {
      const allowance = await checkPremiumAllowed(modelId);
      if (!allowance?.allowed) return { rejected: 'premium-not-allowed' };
    }
    return { resolved };
  };

  // Stickiness exists so one project sees a consistent model across turns.
  // A model reached through repair escalation is a recovery measure, not a
  // choice about the project, so it does not carry forward on its own (H1):
  // the next turn re-routes and only escalates again if it failed again.
  const previousReceipt = session.routingReceipts?.at(-2);
  const previousWasEscalation = previousReceipt?.semanticRecommendation?.decision
    === 'repeated_repair_failure';
  const stickyModel = isFollowUp && !previousWasEscalation
    ? session.previousBuildModel || previousReceipt?.selectedModel
    : null;
  const shouldEscalate = qaFailures >= 2 || recommendation.model === 'deepseek-v4-pro';
  if (stickyModel && ALLOWED_MODELS.has(stickyModel) && !shouldEscalate) {
    const sticky = await admit(stickyModel);
    if (sticky.resolved) {
      deterministicReceipt.policyOverrideReason = 'sticky-session';
      applyModel(session, stickyModel);
      deterministicReceipt.selectedModel = sticky.resolved.model.id;
      deterministicReceipt.actualModel = sticky.resolved.model.id;
      deterministicReceipt.model = sticky.resolved.model.id;
      deterministicReceipt.provider = sticky.resolved.provider;
      return deterministicReceipt;
    }
    deterministicReceipt.stickyRejectedReason = sticky.rejected;
  }

  const admitted = await admit(recommendation.model);
  if (admitted.rejected) {
    deterministicReceipt.policyOverrideReason = admitted.rejected;
    return deterministicReceipt;
  }
  const { resolved } = admitted;

  applyModel(session, recommendation.model);
  deterministicReceipt.selectedModel = recommendation.model;
  deterministicReceipt.actualModel = recommendation.model;
  deterministicReceipt.model = recommendation.model;
  deterministicReceipt.provider = resolved.provider;
  deterministicReceipt.policyOverrideReason = null;
  deterministicReceipt.routerApplied = true;
  return deterministicReceipt;
}

// Temporary compatibility export for older callers during the first rollout.
export async function compareSemanticRouterRoute({
  prompt,
  appModel,
  ...options
} = {}) {
  if (configuredMode() === 'off') return null;
  const recommendation = await recommendModel({ prompt, ...options });
  return recommendation.status === 'ok'
    ? {
        ...recommendation,
        agreed: recommendation.model === appModel,
        appModel,
        shadowModel: recommendation.model,
      }
    : { ...recommendation, appModel };
}
