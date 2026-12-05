import { describe, expect, it } from 'vitest';

import {
  classifyAutoBuild,
  D4F_CAPACITY_OVERFLOW_MODELS,
  getHealthyAutoModelIds,
  receiptForExplicitModel,
  rerouteAutoSessionForCapacity,
  resolveAutoCapacityOverflow,
  routeAutoSession,
  selectAutoModel,
} from '../services/autoModelRouter.js';

const allModels = new Set(['q27fp8', 'd4f', 'deepseek-v4-pro']);

describe('Codebase Auto model router', () => {
  it('sends initial game scaffolds to D4F for dependable tool use', () => {
    expect(selectAutoModel({
      prompt: 'Build a polished grid puzzle with four levels and touch controls.',
      scaffoldId: 'scaffold-game',
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'mid',
      selectedModel: 'd4f',
      reason: 'scaffold-first-build',
    });
  });

  it('sends high-complexity strategy games to Pro', () => {
    expect(selectAutoModel({
      prompt: 'Build a polished tower-defense game with waves, pathing, upgrades, and touch controls.',
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'best',
      selectedModel: 'deepseek-v4-pro',
      reason: 'initial-complex-build',
      signals: { highComplexity: true },
    });
  });

  it('sends complex initial products to Pro', () => {
    expect(selectAutoModel({
      prompt: 'Build a multi-tenant SaaS with OAuth, Stripe billing, a Postgres backend, and role permissions.',
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'best',
      selectedModel: 'deepseek-v4-pro',
      reason: 'initial-complex-build',
      fellBack: false,
    });
  });

  it('sends visual builds and visual follow-ups to in-house DeepSeek Flash', () => {
    expect(classifyAutoBuild({
      prompt: 'Build a polished responsive analytics dashboard.',
    })).toMatchObject({ tier: 'mid', reason: 'visual-build' });

    expect(selectAutoModel({
      prompt: 'Polish the mobile design and animations.',
      isFollowUp: true,
      availableModelIds: allModels,
    })).toMatchObject({ tier: 'mid', selectedModel: 'd4f', reason: 'visual-follow-up' });
  });

  it('sends routine follow-ups to in-house Qwen', () => {
    expect(selectAutoModel({
      prompt: 'Add tests and rename the settings action.',
      isFollowUp: true,
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'fast',
      selectedModel: 'q27fp8',
      reason: 'routine-follow-up',
    });
  });

  it('keeps typed Next follow-ups on DeepSeek Flash', () => {
    expect(selectAutoModel({
      prompt: 'Add client-side validation and a clear success state to the contact form.',
      isFollowUp: true,
      scaffoldId: 'scaffold-next',
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'mid',
      selectedModel: 'd4f',
      reason: 'scaffold-follow-up',
    });
  });

  it('keeps bounded React repairs on Qwen', () => {
    expect(selectAutoModel({
      prompt: 'The project was deliberately given a syntax error and no longer builds. Diagnose and repair it.',
      isFollowUp: true,
      scaffoldId: 'scaffold-react',
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'fast',
      selectedModel: 'q27fp8',
      reason: 'scaffold-repair',
      signals: { repairFollowUp: true },
    });
  });

  it('routes non-React broken-build repairs away from Qwen', () => {
    for (const scaffoldId of ['scaffold-next', 'scaffold-vanilla']) {
      expect(selectAutoModel({
        prompt: 'The project was deliberately given a syntax error and no longer builds. Diagnose and repair it.',
        isFollowUp: true,
        scaffoldId,
        availableModelIds: allModels,
      })).toMatchObject({
        tier: 'mid',
        selectedModel: 'd4f',
        reason: 'repair-follow-up',
        signals: { repairFollowUp: true },
      });
    }
  });

  it('does not mistake a dashboard noun for a visual follow-up', () => {
    expect(selectAutoModel({
      prompt: 'Rename the Dashboard heading, reset its filters, and add a test.',
      isFollowUp: true,
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'fast',
      selectedModel: 'q27fp8',
      reason: 'routine-follow-up',
    });
  });

  it('keeps visual-preservation follow-ups on Qwen', () => {
    expect(selectAutoModel({
      prompt: 'Rename the heading and keep the existing design.',
      isFollowUp: true,
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'fast',
      selectedModel: 'q27fp8',
      reason: 'routine-follow-up',
      signals: { preservesVisuals: true },
    });
  });

  it('sends complex follow-ups to Pro', () => {
    expect(selectAutoModel({
      prompt: 'Add OAuth, Stripe subscription billing, and role permissions.',
      isFollowUp: true,
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'best',
      selectedModel: 'deepseek-v4-pro',
      reason: 'complex-follow-up',
    });
  });

  it('keeps focused initial projects on Flash', () => {
    expect(selectAutoModel({
      prompt: 'Create a compact utility, add tests, and document its keyboard shortcut.',
      availableModelIds: allModels,
    })).toMatchObject({
      tier: 'mid',
      selectedModel: 'd4f',
      reason: 'focused-initial-build',
    });
  });

  it('falls back to Flash when the preferred tier is unavailable', () => {
    expect(selectAutoModel({
      prompt: 'Build a multi-tenant app with OAuth, billing, and a database.',
      availableModelIds: new Set(['d4f']),
    })).toMatchObject({
      tier: 'best',
      preferredModel: 'deepseek-v4-pro',
      selectedModel: 'd4f',
      fellBack: true,
    });
  });

  it('removes models whose providers are unhealthy before deterministic routing', () => {
    const healthy = getHealthyAutoModelIds({
      availableModelIds: allModels,
      isProviderHealthy: (providerId) => providerId !== 'codebase-qwen',
    });
    expect([...healthy]).toEqual(['d4f', 'deepseek-v4-pro']);
    expect(selectAutoModel({
      prompt: 'Rename the heading.',
      isFollowUp: true,
      availableModelIds: healthy,
    })).toMatchObject({
      tier: 'fast',
      preferredModel: 'q27fp8',
      selectedModel: 'd4f',
      fellBack: true,
    });
  });

  it('names the blind default when no provider is healthy instead of passing it off as a route (H4)', () => {
    const decision = selectAutoModel({
      prompt: 'Build a multi-tenant app with OAuth, billing, and a database.',
      availableModelIds: new Set(),
    });
    expect(decision).toMatchObject({
      tier: 'best',
      preferredModel: 'deepseek-v4-pro',
      selectedModel: 'd4f',
      fellBack: true,
      noHealthyProvider: true,
      reason: 'no-healthy-provider',
    });

    const session = {
      autoRouting: true,
      model: 'q27fp8',
      provider: 'codebase-qwen',
      buildCount: 0,
      conversation: { contextWindow: 1 },
    };
    const receipt = routeAutoSession(session, {
      prompt: 'Rename the heading.',
      availableModelIds: new Set(),
    });
    expect(receipt).toMatchObject({
      model: 'd4f',
      reason: 'no-healthy-provider',
      noHealthyProvider: true,
      fellBack: true,
    });
    // The prompt's own classification stays on the receipt for telemetry.
    expect(receipt.classificationReason).toMatch(/-build$/);
  });

  it('updates routable sessions and leaves explicitly selected models pinned', () => {
    const autoSession = {
      autoRouting: true,
      model: 'd4f',
      provider: 'codebase',
      buildCount: 0,
      conversation: { contextWindow: 1 },
    };
    const receipt = routeAutoSession(autoSession, {
      prompt: 'Build a multi-tenant marketplace with OAuth, payments, and a database.',
      availableModelIds: allModels,
      now: 123,
    });

    expect(receipt).toMatchObject({
      at: 123,
      model: 'deepseek-v4-pro',
      provider: 'deepseek',
      tier: 'best',
    });
    expect(autoSession).toMatchObject({
      model: 'deepseek-v4-pro',
      provider: 'deepseek',
      autoRouting: true,
    });

    const pinnedSession = {
      autoRouting: false,
      model: 'deepseek-v4-pro',
      provider: 'deepseek',
    };
    expect(routeAutoSession(pinnedSession, {
      prompt: 'Make the button blue.',
      isFollowUp: true,
      availableModelIds: allModels,
    })).toBeNull();
    expect(pinnedSession.model).toBe('deepseek-v4-pro');
  });

  it('records explicit model builds without consulting Semantic Router', () => {
    const session = {
      autoRouting: false,
      model: 'q27fp8',
      provider: 'codebase-qwen',
      buildCount: 2,
      routingReceipts: [],
    };
    const receipt = receiptForExplicitModel(session, {
      isFollowUp: true,
      now: 123,
    });

    expect(session.model).toBe('q27fp8');
    expect(receipt).toMatchObject({
      at: 123,
      buildNumber: 3,
      phase: 'follow-up',
      model: 'q27fp8',
      provider: 'codebase-qwen',
      selectedModel: 'q27fp8',
      actualModel: 'q27fp8',
      reason: 'explicit-model-choice',
      policyOverrideReason: 'explicit-model-choice',
      semanticRecommendation: {
        status: 'skipped',
        reason: 'explicit-model-choice',
      },
    });
    expect(session.currentRoutingReceipt).toBe(receipt);
    expect(session.routingReceipts).toEqual([receipt]);
  });

  it('does not duplicate Auto receipts', () => {
    expect(receiptForExplicitModel({ autoRouting: true, model: 'd4f' })).toBeNull();
  });

  it('reroutes only Auto D4F sessions when provider capacity is exhausted', () => {
    const session: any = {
      autoRouting: true,
      model: 'd4f',
      provider: 'codebase',
      conversation: { contextWindow: 1 },
    };
    const receipt: any = {
      selectedModel: 'd4f',
      actualModel: 'd4f',
      model: 'd4f',
      provider: 'codebase',
    };

    rerouteAutoSessionForCapacity(session, receipt, { now: 123 });

    expect(session).toMatchObject({
      model: 'deepseek-v4-pro',
      provider: 'deepseek',
    });
    expect(receipt).toMatchObject({
      selectedModel: 'deepseek-v4-pro',
      actualModel: 'deepseek-v4-pro',
      policyOverrideReason: 'provider-capacity-overflow',
      capacityOverflow: {
        at: 123,
        fromModel: 'd4f',
        toModel: 'deepseek-v4-pro',
      },
    });

    const pinned: any = { autoRouting: false, model: 'd4f', provider: 'codebase' };
    const pinnedReceipt: any = { selectedModel: 'd4f' };
    expect(rerouteAutoSessionForCapacity(pinned, pinnedReceipt)).toBe(pinnedReceipt);
    expect(pinned.model).toBe('d4f');
  });

  it('checks capacity substitution without treating project state as model denial', async () => {
    const session: any = {
      autoRouting: true,
      userId: 'user-1',
      model: 'd4f',
      provider: 'codebase',
      conversation: { contextWindow: 1 },
    };
    const receipt: any = {
      selectedModel: 'd4f',
      actualModel: 'd4f',
      model: 'd4f',
      provider: 'codebase',
    };
    const checks: unknown[][] = [];
    const checkAllowed = async (...args: unknown[]) => {
      checks.push(args);
      return { allowed: true };
    };

    const decision = await resolveAutoCapacityOverflow({
      session,
      receipt,
      capacityUsed: 1,
      capacityLimit: 1,
      targetHealthy: true,
      checkAllowed,
      now: 123,
    });

    expect(checks).toEqual([[
      'user-1',
      'deepseek-v4-pro',
      { usageKind: 'inference' },
    ]]);
    expect(decision).toMatchObject({ attempted: true, rerouted: true });
    expect(session).toMatchObject({
      model: 'deepseek-v4-pro',
      provider: 'deepseek',
    });
    expect(receipt).toMatchObject({
      selectedModel: 'deepseek-v4-pro',
      policyOverrideReason: 'provider-capacity-overflow',
      capacityOverflow: {
        at: 123,
        fromModel: 'd4f',
        toModel: 'deepseek-v4-pro',
      },
    });
  });

  it('keeps D4F queued when model-level capacity substitution is denied', async () => {
    const session: any = {
      autoRouting: true,
      userId: 'user-1',
      model: 'd4f',
      provider: 'codebase',
    };
    const receipt: any = {
      selectedModel: 'd4f',
      actualModel: 'd4f',
      model: 'd4f',
      provider: 'codebase',
    };

    const decision = await resolveAutoCapacityOverflow({
      session,
      receipt,
      capacityUsed: 1,
      capacityLimit: 1,
      targetHealthy: true,
      targetModel: 'deepseek-v4-pro',
      checkAllowed: async () => ({
        allowed: false,
        reason: 'No any-model turns remaining.',
      }),
      now: 456,
    });

    expect(decision).toMatchObject({ attempted: true, rerouted: false });
    expect(session).toMatchObject({ model: 'd4f', provider: 'codebase' });
    expect(receipt).toMatchObject({
      selectedModel: 'd4f',
      capacityOverflowDenied: {
        at: 456,
        reason: 'No any-model turns remaining.',
        fromModel: 'd4f',
        requestedModel: 'deepseek-v4-pro',
        attempts: [{
          model: 'deepseek-v4-pro',
          allowed: false,
          reason: 'No any-model turns remaining.',
        }],
      },
    });
  });

  it('uses Pro as the only automatic D4F capacity overflow target', async () => {
    const checks: string[] = [];
    const receipt: any = { selectedModel: 'd4f' };
    const decision = await resolveAutoCapacityOverflow({
      session: { autoRouting: true, userId: 'user-1' },
      receipt,
      capacityUsed: 1,
      capacityLimit: 1,
      targetHealthy: true,
      checkAllowed: async (_userId: string, modelId: string) => {
        checks.push(modelId);
        return { allowed: true };
      },
    });

    expect(D4F_CAPACITY_OVERFLOW_MODELS).toEqual(['deepseek-v4-pro']);
    expect(checks).toEqual(['deepseek-v4-pro']);
    expect(decision).toMatchObject({ attempted: true, rerouted: true });
    expect(receipt.selectedModel).toBe('deepseek-v4-pro');
  });

  it('does not select cloud Flash when Pro overflow is denied', async () => {
    const checks: string[] = [];
    const receipt: any = { selectedModel: 'd4f' };
    const decision = await resolveAutoCapacityOverflow({
      session: { autoRouting: true, userId: 'user-1' },
      receipt,
      capacityUsed: 1,
      capacityLimit: 1,
      targetHealthy: true,
      checkAllowed: async (_userId: string, modelId: string) => {
        checks.push(modelId);
        return modelId === 'deepseek-v4-flash'
          ? { allowed: true }
          : { allowed: false, reason: 'Pro denied' };
      },
    });

    expect(checks).toEqual(['deepseek-v4-pro']);
    expect(decision).toMatchObject({ attempted: true, rerouted: false });
    expect(receipt).toMatchObject({
      selectedModel: 'd4f',
      capacityOverflowDenied: {
        requestedModel: 'deepseek-v4-pro',
      },
    });
  });

  it('keeps D4F queued when Pro overflow is denied', async () => {
    const receipt: any = { selectedModel: 'd4f' };
    const decision = await resolveAutoCapacityOverflow({
      session: { autoRouting: true, userId: 'user-1' },
      receipt,
      capacityUsed: 1,
      capacityLimit: 1,
      targetHealthy: true,
      checkAllowed: async (_userId: string, modelId: string) => ({
        allowed: false,
        reason: `${modelId} denied`,
      }),
      now: 987,
    });

    expect(decision).toMatchObject({
      attempted: true,
      rerouted: false,
      allowance: { allowed: false, reason: 'deepseek-v4-pro denied' },
      attempts: [
        { model: 'deepseek-v4-pro', allowed: false },
      ],
    });
    expect(receipt).toMatchObject({
      selectedModel: 'd4f',
      capacityOverflowDenied: {
        at: 987,
        requestedModel: 'deepseek-v4-pro',
        attempts: [
          { model: 'deepseek-v4-pro', allowed: false },
        ],
      },
    });
  });

  it('does not check capacity substitution below the provider limit', async () => {
    let checks = 0;
    const receipt: any = { selectedModel: 'd4f' };
    const decision = await resolveAutoCapacityOverflow({
      session: { autoRouting: true, userId: 'user-1' },
      receipt,
      capacityUsed: 0,
      capacityLimit: 1,
      targetHealthy: true,
      checkAllowed: async () => {
        checks += 1;
        return { allowed: true };
      },
    });

    expect(checks).toBe(0);
    expect(decision).toEqual({
      receipt,
      attempted: false,
      rerouted: false,
      allowance: null,
    });
  });
});
