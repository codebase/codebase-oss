import { describe, expect, it, vi } from 'vitest';

import {
  compactSemanticRouterText,
  isSemanticRouterCanary,
  recommendModel,
  SEMANTIC_ROUTER_TEXT_MAX_BYTES,
  resolveSemanticRecommendation,
} from '../services/semanticRouter.js';

function deterministicReceipt(model = 'q27fp8') {
  return {
    at: 1,
    phase: 'initial',
    model,
    selectedModel: model,
    provider: model === 'd4f' ? 'codebase' : 'codebase-qwen',
    reason: 'test-baseline',
  };
}

function autoSession(overrides = {}) {
  return {
    sessionId: 'session-stable-1',
    autoRouting: true,
    model: 'q27fp8',
    provider: 'codebase-qwen',
    routingReceipts: [],
    conversation: { contextWindow: 1 },
    ...overrides,
  };
}

describe('semantic router recommendation contract', () => {
  it('sends build context and accepts an allowlisted structured response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      model: 'd4f',
      decision: 'visual_build',
      confidence: 0.84,
      routerVersion: '2026-07-27',
    }), { status: 200 }));

    await expect(recommendModel({
      prompt: 'Build a polished dashboard',
      scaffold: 'react',
      phase: 'initial',
      previousModel: null,
      qaFailures: 0,
      fetchImpl,
      routerUrl: 'http://router.internal:8080',
      now: vi.fn().mockReturnValueOnce(100).mockReturnValueOnce(124),
    })).resolves.toEqual({
      status: 'ok',
      model: 'd4f',
      decision: 'visual_build',
      confidence: 0.84,
      routerVersion: '2026-07-27',
      latencyMs: 24,
      inputBytes: 26,
      sourceInputBytes: 26,
      inputTruncated: false,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://router.internal:8080/api/v1/eval',
      expect.objectContaining({
        body: JSON.stringify({
          text: 'Build a polished dashboard',
          context: {
            scaffold: 'react',
            phase: 'initial',
            previousModel: null,
            qaFailures: 0,
          },
        }),
      }),
    );
  });

  it('bounds classifier input by UTF-8 bytes while preserving request intent at both ends', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      model: 'deepseek-v4-pro',
      decision: 'complex_architecture',
      confidence: 0.9,
    }), { status: 200 }));
    const prompt = `Build a polished marketplace ${'visual details '.repeat(180)} with billing and role based access controls`;

    const result = await recommendModel({
      prompt,
      fetchImpl,
      routerUrl: 'http://router.internal:8080',
      now: () => 1,
    });
    const request = JSON.parse(fetchImpl.mock.calls[0][1].body);

    expect(Buffer.byteLength(request.text, 'utf8')).toBeLessThanOrEqual(SEMANTIC_ROUTER_TEXT_MAX_BYTES);
    expect(request.text).toMatch(/^Build a polished marketplace/);
    expect(request.text).toMatch(/billing and role based access controls$/);
    expect(result).toMatchObject({
      status: 'ok',
      inputBytes: Buffer.byteLength(request.text, 'utf8'),
      sourceInputBytes: Buffer.byteLength(prompt.replace(/\s+/g, ' ').trim(), 'utf8'),
      inputTruncated: true,
    });
  });

  it('never splits multi-byte characters and leaves compact input stable', () => {
    const long = `Build a game ${'🚀'.repeat(400)} with a score board`;
    const compacted = compactSemanticRouterText(long);
    expect(Buffer.byteLength(compacted.text, 'utf8')).toBeLessThanOrEqual(SEMANTIC_ROUTER_TEXT_MAX_BYTES);
    expect(compacted.text).not.toContain('�');
    expect(compacted.inputTruncated).toBe(true);
    expect(compacted.sourceInputBytes).toBeGreaterThan(compacted.inputBytes);
    expect(compactSemanticRouterText('  Fix\n\nthe button  ')).toEqual({
      text: 'Fix the button',
      inputBytes: 14,
      sourceInputBytes: 14,
      inputTruncated: false,
    });
    expect(compactSemanticRouterText('🚀 rocket', 3)).toEqual({
      text: '',
      inputBytes: 0,
      sourceInputBytes: 11,
      inputTruncated: true,
    });
  });

  it('reports the exact 799, 800, and 801 byte boundary', () => {
    const below = compactSemanticRouterText('a'.repeat(799));
    const exact = compactSemanticRouterText('b'.repeat(800));
    const above = compactSemanticRouterText('c'.repeat(801));

    expect(below).toMatchObject({ inputBytes: 799, sourceInputBytes: 799, inputTruncated: false });
    expect(exact).toMatchObject({ inputBytes: 800, sourceInputBytes: 800, inputTruncated: false });
    expect(above).toMatchObject({ inputBytes: 800, sourceInputBytes: 801, inputTruncated: true });
  });

  it('applies repeated-repair context after router intent classification', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      model: 'deepseek-v4-pro',
      decision: 'repeated_repair_failure',
      confidence: 1,
    }), { status: 200 }));

    const result = await recommendModel({
      prompt: 'Repair the remaining issue',
      scaffold: 'scaffold-react',
      phase: 'follow-up',
      previousModel: 'd4f',
      qaFailures: 2,
      fetchImpl,
      routerUrl: 'http://router.internal:8080',
      now: () => 1,
    });

    expect(result).toMatchObject({
      status: 'ok',
      model: 'deepseek-v4-pro',
      decision: 'repeated_repair_failure',
      confidence: 1,
    });
    const request = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(request.text).toBe('Repair the remaining issue');
    expect(request.context).toMatchObject({
      phase: 'follow-up',
      previousModel: 'd4f',
      qaFailures: 2,
    });
  });

  it('normalizes non-premium follow-ups to routine Qwen recommendations', async () => {
    const result = await recommendModel({
      prompt: 'Add a pricing toggle while preserving the visual design',
      phase: 'follow-up',
      fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({
        routing_decision: 'visual_build',
        recommended_models: ['d4f'],
        confidence: 1,
      }), { status: 200 })),
      routerUrl: 'http://router.internal:8080',
      now: () => 1,
    });

    expect(result).toMatchObject({
      status: 'ok',
      model: 'q27fp8',
      decision: 'routine_follow_up',
      confidence: 1,
    });
  });

  it('rejects empty and unknown router decisions', async () => {
    for (const body of [{}, { routing_decision: 'surprise_route', recommended_models: ['q27fp8'] }]) {
      const result = await recommendModel({
        prompt: 'Build something',
        fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })),
        routerUrl: 'http://router.internal:8080',
        now: () => 1,
      });
      expect(result).toMatchObject({
        status: 'error',
        error: 'semantic-router-invalid-recommendation',
      });
    }
  });

  it('supports the deployed decision-only response while enforcing the allowlist', async () => {
    const accepted = await recommendModel({
      prompt: 'Create a game',
      fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({
        routing_decision: 'complete_build',
      }), { status: 200 })),
      routerUrl: 'http://router.internal:8080',
      now: () => 1,
    });
    expect(accepted).toMatchObject({ status: 'ok', model: 'd4f' });

    const rejected = await recommendModel({
      prompt: 'Create a game',
      fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({
        model: 'unreviewed-model',
        decision: 'visual_build',
      }), { status: 200 })),
      routerUrl: 'http://router.internal:8080',
      now: () => 1,
    });
    expect(rejected).toMatchObject({
      status: 'error',
      error: 'semantic-router-invalid-recommendation',
    });
  });

  it('normalizes the deployed vLLM Semantic Router response shape', async () => {
    const result = await recommendModel({
      prompt: 'Create a game',
      fetchImpl: vi.fn().mockResolvedValue(new Response(JSON.stringify({
        routing_decision: 'complete_build',
        recommended_models: ['d4f'],
        decision_result: {
          used_signals: {
            keywords: ['full_build'],
            complexity: ['coding_difficulty:medium'],
          },
        },
        metrics: {
          keyword: { confidence: 1 },
          complexity: { confidence: 0.18 },
        },
      }), { status: 200 })),
      routerUrl: 'http://router.internal:8080',
      now: () => 1,
    });

    expect(result).toMatchObject({
      status: 'ok',
      model: 'd4f',
      decision: 'complete_build',
      confidence: 1,
    });
  });

  it('turns HTTP and timeout failures into fallback-safe error results', async () => {
    await expect(recommendModel({
      prompt: 'Build an app',
      fetchImpl: vi.fn().mockResolvedValue(new Response('', { status: 503 })),
      routerUrl: 'http://router.internal:8080',
      now: () => 10,
    })).resolves.toMatchObject({
      status: 'error',
      error: 'semantic router returned HTTP 503',
    });

    const timeout = new DOMException('timed out', 'TimeoutError');
    await expect(recommendModel({
      prompt: 'Build an app',
      fetchImpl: vi.fn().mockRejectedValue(timeout),
      routerUrl: 'http://router.internal:8080',
      now: () => 10,
    })).resolves.toMatchObject({
      status: 'error',
      error: 'semantic-router-timeout',
    });
  });

  it('uses stable deterministic canary membership', () => {
    const first = isSemanticRouterCanary('same-session', 25);
    for (let i = 0; i < 10; i += 1) {
      expect(isSemanticRouterCanary('same-session', 25)).toBe(first);
    }
    expect(isSemanticRouterCanary('anything', 0)).toBe(false);
    expect(isSemanticRouterCanary('anything', 100)).toBe(true);
  });
});

describe('Codebase semantic recommendation policy', () => {
  const recommends = (model, extra = {}) => vi.fn().mockResolvedValue({
    status: 'ok',
    model,
    decision: 'test-decision',
    confidence: 0.9,
    routerVersion: 'test',
    latencyMs: 2,
    ...extra,
  });

  it('records shadow recommendations without applying them', async () => {
    const session = autoSession();
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('q27fp8'),
      prompt: 'Build a polished game',
      mode: 'shadow',
      recommendModelFn: recommends('d4f'),
    });
    expect(session.model).toBe('q27fp8');
    expect(receipt).toMatchObject({
      recommendedModel: 'd4f',
      selectedModel: 'q27fp8',
      policyOverrideReason: 'shadow-only',
      canaryEnrolled: false,
    });
  });

  it('applies an active healthy recommendation', async () => {
    const session = autoSession();
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('q27fp8'),
      prompt: 'Build a polished game',
      mode: 'active',
      recommendModelFn: recommends('d4f'),
      isProviderHealthy: () => true,
    });
    expect(session.model).toBe('d4f');
    expect(receipt).toMatchObject({
      recommendedModel: 'd4f',
      selectedModel: 'd4f',
      routerApplied: true,
      policyOverrideReason: null,
    });
  });

  it('keeps deterministic routing for low-confidence recommendations', async () => {
    const session = autoSession({ model: 'deepseek-v4-pro', provider: 'deepseek' });
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('deepseek-v4-pro'),
      prompt: 'Build a collaborative application',
      mode: 'active',
      recommendModelFn: recommends('q27fp8', { confidence: 0 }),
    });
    expect(session.model).toBe('deepseek-v4-pro');
    expect(receipt).toMatchObject({
      recommendedModel: 'q27fp8',
      selectedModel: 'deepseek-v4-pro',
      recommendationPolicyReason: 'low-confidence',
      policyOverrideReason: 'low-confidence',
    });
  });

  it('keeps follow-up sessions sticky unless the route escalates', async () => {
    const session = autoSession({ previousBuildModel: 'd4f' });
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('q27fp8'),
      prompt: 'Rename a button',
      isFollowUp: true,
      mode: 'active',
      recommendModelFn: recommends('q27fp8'),
    });
    expect(session.model).toBe('d4f');
    expect(receipt).toMatchObject({
      selectedModel: 'd4f',
      policyOverrideReason: 'sticky-session',
    });
  });

  it('does not stick to a model that was only reached by repair escalation (H1)', async () => {
    // Turn N escalated to Pro because turn N-1 failed QA twice. Turn N+1 has
    // a clean previous build, so the sticky path must not carry Pro forward
    // simply because it happened to be the last model.
    const session = autoSession({
      previousBuildModel: 'deepseek-v4-pro',
      routingReceipts: [
        {
          selectedModel: 'deepseek-v4-pro',
          semanticRecommendation: { status: 'ok', decision: 'repeated_repair_failure' },
        },
        deterministicReceipt('q27fp8'),
      ],
    });
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: session.routingReceipts.at(-1),
      prompt: 'Rename a button',
      isFollowUp: true,
      qaFailures: 0,
      mode: 'active',
      recommendModelFn: recommends('q27fp8'),
    });
    expect(session.model).toBe('d4f'); // q27fp8 resolves to d4f in the registry
    expect(receipt.policyOverrideReason).not.toBe('sticky-session');
    expect(receipt).toMatchObject({ selectedModel: 'q27fp8', routerApplied: true });
  });

  it('re-checks provider health before sticking to the previous model (H3)', async () => {
    const session = autoSession({ previousBuildModel: 'deepseek-v4-pro' });
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('q27fp8'),
      prompt: 'Rename a button',
      isFollowUp: true,
      mode: 'active',
      recommendModelFn: recommends('q27fp8'),
      isProviderHealthy: (provider) => provider !== 'deepseek',
    });
    expect(session.model).toBe('d4f');
    expect(receipt).toMatchObject({
      selectedModel: 'q27fp8',
      stickyRejectedReason: 'provider-unhealthy',
      routerApplied: true,
    });
    expect(receipt.policyOverrideReason).not.toBe('sticky-session');
  });

  it('re-checks premium entitlement before sticking to Pro (H3)', async () => {
    const session = autoSession({ previousBuildModel: 'deepseek-v4-pro' });
    const checkPremiumAllowed = vi.fn().mockResolvedValue({ allowed: false });
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('q27fp8'),
      prompt: 'Rename a button',
      isFollowUp: true,
      mode: 'active',
      recommendModelFn: recommends('q27fp8'),
      checkPremiumAllowed,
    });
    expect(checkPremiumAllowed).toHaveBeenCalledWith('deepseek-v4-pro');
    expect(session.model).toBe('d4f');
    expect(receipt).toMatchObject({
      selectedModel: 'q27fp8',
      stickyRejectedReason: 'premium-not-allowed',
      routerApplied: true,
    });
  });

  it('rejects Pro when billing policy denies it', async () => {
    const session = autoSession({ model: 'd4f', provider: 'codebase' });
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('d4f'),
      prompt: 'Build a complex app',
      mode: 'active',
      recommendModelFn: recommends('deepseek-v4-pro'),
      checkPremiumAllowed: vi.fn().mockResolvedValue({ allowed: false }),
    });
    expect(session.model).toBe('d4f');
    expect(receipt).toMatchObject({
      selectedModel: 'd4f',
      policyOverrideReason: 'premium-not-allowed',
    });
  });

  it('rejects recommendations for unhealthy providers', async () => {
    const session = autoSession();
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('q27fp8'),
      prompt: 'Build a visual app',
      mode: 'active',
      recommendModelFn: recommends('d4f'),
      isProviderHealthy: () => false,
    });
    expect(session.model).toBe('q27fp8');
    expect(receipt).toMatchObject({
      selectedModel: 'q27fp8',
      policyOverrideReason: 'provider-unhealthy',
    });
  });

  it('preserves deterministic routing when the router errors', async () => {
    const session = autoSession();
    const receipt = await resolveSemanticRecommendation({
      session,
      deterministicReceipt: deterministicReceipt('q27fp8'),
      prompt: 'Build an app',
      mode: 'active',
      recommendModelFn: vi.fn().mockResolvedValue({
        status: 'error',
        error: 'semantic-router-timeout',
        latencyMs: 500,
      }),
    });
    expect(session.model).toBe('q27fp8');
    expect(receipt).toMatchObject({ policyOverrideReason: 'router-error' });
  });

  it('never routes an explicitly pinned session', async () => {
    const receipt = deterministicReceipt('q27fp8');
    const result = await resolveSemanticRecommendation({
      session: autoSession({ autoRouting: false, model: 'deepseek-v4-pro' }),
      deterministicReceipt: receipt,
      mode: 'active',
      recommendModelFn: recommends('d4f'),
    });
    expect(result).toBe(receipt);
  });
});
