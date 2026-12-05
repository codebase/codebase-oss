import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { buildBudgetBreach, processAgentEvents } from '../agent/buildEventProcessor.js';
// @ts-expect-error — plain JS module
import { AgentEvent } from '../agent/agentLoop.js';
// @ts-expect-error — plain JS module
import {
  MIN_KEY_BUILD_CREDITS,
  estimateKeyCredits,
  keyBudgetForLiveCheck,
  keyBudgetUsage,
  keyInFlightCredits,
  noteKeyBuildEstimate,
  parseBudgetCredits,
  releaseKeyBudget,
  reserveKeyBudget,
  settleKeyBudget,
} from '../lib/apiKeyBudget.js';
// @ts-expect-error — plain JS module
import { DEFAULT_MODEL } from '../providers/registry.js';

describe('api key budget helpers', () => {
  it('parses owner input: null/undefined = no limit, whole credits only', () => {
    expect(parseBudgetCredits(undefined)).toEqual({ value: null });
    expect(parseBudgetCredits(null)).toEqual({ value: null });
    expect(parseBudgetCredits(0)).toEqual({ value: 0 });
    expect(parseBudgetCredits(2500)).toEqual({ value: 2500 });
    for (const bad of [-5, 2.5, '100', Number.NaN, 1e12]) {
      expect(parseBudgetCredits(bad)).toHaveProperty('error');
    }
  });

  it('reports remaining budget, floored at zero', () => {
    expect(keyBudgetUsage({ budgetCredits: 100, creditsSpent: 30 })).toEqual({
      budgetCredits: 100, creditsSpent: 30, creditsRemaining: 70,
    });
    expect(keyBudgetUsage({ budgetCredits: 100, creditsSpent: 130 }).creditsRemaining).toBe(0);
    expect(keyBudgetUsage({}).creditsRemaining).toBeNull();
  });

  it('denies a build only for a stored key without room for one', () => {
    const fits = reserveKeyBudget({ prefix: 'cb_live_d1', budgetCredits: 100, creditsSpent: 90 });
    expect(fits.denial).toBeUndefined();
    releaseKeyBudget(null, fits.reservation);
    expect(reserveKeyBudget({ prefix: 'cb_live_d2', budgetCredits: null, creditsSpent: 1e6 }).denial).toBeUndefined();
    // OAuth tokens and the static gateway key carry no prefix and no budget.
    expect(reserveKeyBudget({ scopes: ['admin:*'] })).toEqual({ reservation: null });

    const { denial } = reserveKeyBudget({ prefix: 'cb_live_d3', budgetCredits: 100, creditsSpent: 100 });
    expect(denial).toMatchObject({
      allowed: false,
      code: 'key-budget-exhausted',
      keyBudget: { prefix: 'cb_live_d3', budgetCredits: 100, creditsSpent: 100, creditsRemaining: 0 },
    });
    expect(denial.reason).toContain('100-credit spending limit');

    // Less left than the smallest build: refused, remaining still reported.
    const crumbs = reserveKeyBudget({ prefix: 'cb_live_d4', budgetCredits: 100, creditsSpent: 100 - MIN_KEY_BUILD_CREDITS + 1 });
    expect(crumbs.denial?.keyBudget.creditsRemaining).toBe(MIN_KEY_BUILD_CREDITS - 1);
  });

  it('reserves what a build may spend', () => {
    const { reservation } = reserveKeyBudget({ prefix: 'cb_live_s1', budgetCredits: 500, creditsSpent: 200 });
    expect(reservation).toMatchObject({
      prefix: 'cb_live_s1', budgetCredits: 500, creditsSpent: 200, creditsRemaining: 300,
    });
    releaseKeyBudget(null, reservation);
  });
  it('estimates in-flight credits at the retail floor, not wholesale', () => {
    // $0.10 wholesale -> $0.15 retail floor -> 150 credits.
    expect(estimateKeyCredits(0.1)).toBe(150);
  });
});

describe('key budget under concurrent builds', () => {
  it('refuses a second build when the first holds the rest of the budget', () => {
    const key = { prefix: 'cb_live_c1', budgetCredits: 100, creditsSpent: 100 - (MIN_KEY_BUILD_CREDITS * 3) / 2 };
    const first = reserveKeyBudget(key);
    expect(first.reservation).toBeTruthy();
    const second = reserveKeyBudget(key);
    expect(second.denial).toMatchObject({
      code: 'key-budget-exhausted',
      keyBudget: { creditsInFlight: MIN_KEY_BUILD_CREDITS },
    });
    expect(second.denial.reason).toContain('still running on this API key');

    // Released on the first build's end, the next build is allowed.
    releaseKeyBudget(null, first.reservation);
    releaseKeyBudget(null, first.reservation);
    const third = reserveKeyBudget(key);
    expect(third.reservation).toBeTruthy();
    releaseKeyBudget(null, third.reservation);
    expect(keyInFlightCredits('cb_live_c1')).toBe(0);
  });

  it('counts the live estimate of other builds against a new one', () => {
    const key = { prefix: 'cb_live_c2', budgetCredits: 1000, creditsSpent: 0 };
    const a = reserveKeyBudget(key).reservation;
    noteKeyBuildEstimate(a, 995);
    expect(reserveKeyBudget(key).denial?.keyBudget).toMatchObject({ creditsRemaining: 1000, creditsInFlight: 995 });
    releaseKeyBudget(null, a);
  });

  it('gives a running build only what the key\'s other builds leave it', () => {
    const key = { prefix: 'cb_live_c3', budgetCredits: 1000, creditsSpent: 0 };
    const a = reserveKeyBudget(key).reservation;
    const b = reserveKeyBudget(key).reservation;
    noteKeyBuildEstimate(a, 600);
    expect(keyBudgetForLiveCheck(b)).toEqual({ budgetCredits: 1000, creditsRemaining: 400 });
    // $0.30 wholesale = 450 credits: B passes the line A leaves it.
    expect(buildBudgetBreach({ totalCost: 0.3, fallbackCost: null, keyBudget: keyBudgetForLiveCheck(b) }))
      .toMatchObject({ code: 'key-budget-exhausted' });
    expect(buildBudgetBreach({ totalCost: 0.2, fallbackCost: null, keyBudget: keyBudgetForLiveCheck(b) })).toBeNull();
    releaseKeyBudget(null, a);
    releaseKeyBudget(null, b);
  });

  it('lets the settled debit replace the estimate without counting it twice', () => {
    const key = { prefix: 'cb_live_c4', budgetCredits: 1000, creditsSpent: 100 };
    const a = reserveKeyBudget(key).reservation;
    noteKeyBuildEstimate(a, 300);
    settleKeyBudget(a, 420);
    expect(keyInFlightCredits('cb_live_c4')).toBe(0);
    // A key record read before the debit landed still sees the settled spend.
    const b = reserveKeyBudget(key).reservation;
    expect(b).toMatchObject({ creditsSpent: 420, creditsRemaining: 580 });
    releaseKeyBudget(null, a);
    releaseKeyBudget(null, b);
  });

  it('refuses the next build after a final debit overshoots, never showing negative', () => {
    const key = { prefix: 'cb_live_c5', budgetCredits: 100, creditsSpent: 0 };
    const a = reserveKeyBudget(key).reservation;
    settleKeyBudget(a, 130);
    releaseKeyBudget(null, a);
    const next = reserveKeyBudget(key);
    expect(next.denial?.keyBudget).toMatchObject({ creditsSpent: 130, creditsRemaining: 0 });
    expect(keyBudgetUsage({ budgetCredits: 100, creditsSpent: 130 }).creditsRemaining).toBe(0);
  });

  it('never limits a key without a budget', () => {
    const key = { prefix: 'cb_live_c6', budgetCredits: null, creditsSpent: 1e6 };
    const reservations = [1, 2, 3].map(() => reserveKeyBudget(key).reservation);
    for (const r of reservations) {
      expect(r).toMatchObject({ prefix: 'cb_live_c6', budgetCredits: null });
      expect(keyBudgetForLiveCheck(r)).toBeNull();
      releaseKeyBudget(null, r);
    }
  });
});

describe('key budget breach', () => {
  const keyBudget = { prefix: 'cb_live_a', budgetCredits: 1000, creditsSpent: 900, creditsRemaining: 100 };

  it('stops a build that spends past what the key has left', () => {
    // $0.07 wholesale ~ 105 credits retail > 100 left.
    const breach = buildBudgetBreach({ totalCost: 0.07, fallbackCost: null, keyBudget });
    expect(breach).toMatchObject({ code: 'key-budget-exhausted', limit: 1000, fallback: false });
    expect(breach.message).toContain('API key');
    expect(breach.message).toContain('1000-credit spending limit');
    expect(breach.message).toContain('The files written so far are kept');
  });

  it('lets the build run while it is inside the key budget', () => {
    expect(buildBudgetBreach({ totalCost: 0.06, fallbackCost: null, keyBudget })).toBeNull();
  });

  it('ignores keys without a limit and keeps the safety cap', () => {
    const unlimited = { ...keyBudget, budgetCredits: null, creditsRemaining: null };
    expect(buildBudgetBreach({ totalCost: 3.0, fallbackCost: null, keyBudget: unlimited })).toBeNull();
    expect(buildBudgetBreach({ totalCost: 3.6, fallbackCost: null, keyBudget: unlimited }))
      .toMatchObject({ code: 'budget-exceeded' });
  });

  it('aborts a running API-key build once its usage crosses the key budget', async () => {
    const tight = { prefix: 'cb_live_tight', budgetCredits: 1, creditsSpent: 0, creditsRemaining: 1, estimateCredits: 0, settled: false };
    async function* loop() {
      yield {
        type: AgentEvent.USAGE,
        usage: { prompt_tokens: 2_000_000, completion_tokens: 200_000 },
      };
      yield { type: AgentEvent.DONE, reason: 'done' };
    }
    const sent: string[] = [];
    const session: any = {
      sessionId: 'sess-key-budget',
      model: DEFAULT_MODEL,
      abortController: new AbortController(),
      abortCause: null,
      apiKeyBudget: tight,
      _buildTokens: { input: 0, output: 0, cachedInput: 0 },
      _buildToolCallCount: 0,
      conversation: { getStats: () => ({ estimatedTokens: 0 }) },
    };
    await processAgentEvents(loop(), { session, sendAll: (type: string) => sent.push(type), actionLog: [] });

    expect(session.abortController.signal.aborted).toBe(true);
    expect(session.abortCause).toMatchObject({ code: 'key-budget-exhausted' });
  });
});

describe('live key check across running builds', () => {
  it('stops build B once A and B together pass what the key has left', async () => {
    const key = { prefix: 'cb_live_live', budgetCredits: 100, creditsSpent: 0 };
    const a = reserveKeyBudget(key).reservation;
    const b = reserveKeyBudget(key).reservation;
    noteKeyBuildEstimate(a, 85);
    // 400k input + 40k output on the default model: a few dozen credits,
    // inside 100 alone but past the 15 that A leaves.
    async function* loop() {
      yield { type: AgentEvent.USAGE, usage: { prompt_tokens: 400_000, completion_tokens: 40_000 } };
      yield { type: AgentEvent.DONE, reason: 'done' };
    }
    const session: any = {
      sessionId: 'sess-b',
      model: DEFAULT_MODEL,
      abortController: new AbortController(),
      abortCause: null,
      apiKeyBudget: b,
      _buildTokens: { input: 0, output: 0, cachedInput: 0 },
      _buildToolCallCount: 0,
      conversation: { getStats: () => ({ estimatedTokens: 0 }) },
    };
    await processAgentEvents(loop(), { session, sendAll: () => {}, actionLog: [] });
    expect(b.estimateCredits).toBeGreaterThan(15);
    expect(b.estimateCredits).toBeLessThan(100);
    expect(session.abortCause).toMatchObject({ code: 'key-budget-exhausted' });
    releaseKeyBudget(null, a);
    releaseKeyBudget(null, b);
  });
});

describe('key budget billing', () => {
  it('charges the tokens a key-budget stop consumed, like a user cancel', async () => {
    // @ts-expect-error — plain JS module
    const { evaluateBuildOutcome } = await import('../agent/evaluateBuildOutcome.js');
    expect(evaluateBuildOutcome({ aborted: true, abortCode: 'key-budget-exhausted' })).toEqual({
      outcome: 'aborted', consumeTurn: false, chargeMetered: true,
    });
  });

  it('attributes every debit of an API-key build to that key', async () => {
    // @ts-expect-error — plain JS module
    const { debitBuildCredits } = await import('../agent/build/creditDebiting.js');
    const settleBuildUsage = vi.fn().mockResolvedValue({ costMicrodollars: 20, creditsCharged: 6,
      segments: [{ model: 'model-a', costMicrodollars: 10, creditsCharged: 3 },
        { model: 'model-b', costMicrodollars: 10, creditsCharged: 3 }] });
    const services = {
      settleBuildUsage,
      logUsage: vi.fn().mockResolvedValue(undefined),
      getBalance: vi.fn().mockResolvedValue({ creditsRemaining: 10 }),
    };
    const session: any = {
      userId: 'owner-1',
      sessionId: 'sess-1',
      apiKeyBudget: { prefix: 'cb_live_a', budgetCredits: 100, creditsSpent: 0, creditsRemaining: 100 },
      _buildTokens: {
        input: 2000, output: 400, cachedInput: 0,
        byModel: { 'model-a': { input: 1000, output: 200, cachedInput: 0 }, 'model-b': { input: 1000, output: 200, cachedInput: 0 } },
      },
      currentRoutingReceipt: { actualModel: 'model-b' },
    };
    await debitBuildCredits(session, 'model-a', false, vi.fn(), true, { outcome: 'success', consumeTurn: true }, {
      services,
      resolveModelFn: () => ({ provider: 'p', model: { costTier: 'cheap' } }),
      log: { info: vi.fn(), warn: vi.fn() },
    });
    expect(settleBuildUsage).toHaveBeenCalledTimes(1);
    expect(settleBuildUsage).toHaveBeenCalledWith('owner-1', expect.objectContaining({
      apiKeyPrefix: 'cb_live_a', segments: [expect.objectContaining({ model: 'model-a' }),
        expect.objectContaining({ model: 'model-b' })],
    }));
  });

  it('settles the key reservation with the spend the debit recorded', async () => {
    // @ts-expect-error — plain JS module
    const { debitBuildCredits } = await import('../agent/build/creditDebiting.js');
    const reservation = reserveKeyBudget({ prefix: 'cb_live_settle', budgetCredits: 1000, creditsSpent: 50 }).reservation;
    noteKeyBuildEstimate(reservation, 200);
    const session: any = {
      userId: 'owner-1',
      sessionId: 'sess-settle',
      apiKeyBudget: reservation,
      _buildTokens: { input: 2000, output: 400, cachedInput: 0 },
    };
    await debitBuildCredits(session, 'model-a', false, vi.fn(), true, { outcome: 'success', consumeTurn: true }, {
      services: {
        settleBuildUsage: vi.fn().mockResolvedValue({ costMicrodollars: 10, creditsCharged: 230,
          segments: [{ model: 'model-a', costMicrodollars: 10, creditsCharged: 230, apiKeyCreditsSpent: 280 }] }),
        logUsage: vi.fn().mockResolvedValue(undefined),
        getBalance: vi.fn().mockResolvedValue({ creditsRemaining: 10 }),
      },
      resolveModelFn: () => ({ provider: 'p', model: {} }),
      log: { info: vi.fn(), warn: vi.fn() },
    });
    expect(reservation.settled).toBe(true);
    expect(keyInFlightCredits('cb_live_settle')).toBe(0);
    const next = reserveKeyBudget({ prefix: 'cb_live_settle', budgetCredits: 1000, creditsSpent: 50 }).reservation;
    expect(next).toMatchObject({ creditsSpent: 280, creditsRemaining: 720 });
    releaseKeyBudget(null, reservation);
    releaseKeyBudget(null, next);
  });

  it('does not attribute a browser build to any key', async () => {
    // @ts-expect-error — plain JS module
    const { debitBuildCredits } = await import('../agent/build/creditDebiting.js');
    const settleBuildUsage = vi.fn().mockResolvedValue({ costMicrodollars: 10, creditsCharged: 3,
      segments: [{ model: 'model-a', costMicrodollars: 10, creditsCharged: 3 }] });
    await debitBuildCredits(
      { userId: 'owner-1', sessionId: 'sess-2', _buildTokens: { input: 10, output: 10, cachedInput: 0 } },
      'model-a', false, vi.fn(), true, { outcome: 'success', consumeTurn: true },
      {
        services: { settleBuildUsage, logUsage: vi.fn(), getBalance: vi.fn().mockResolvedValue({ creditsRemaining: 1 }) },
        resolveModelFn: () => ({ provider: 'p', model: {} }),
        log: { info: vi.fn(), warn: vi.fn() },
      },
    );
    expect(settleBuildUsage).toHaveBeenCalledTimes(1);
    expect(settleBuildUsage.mock.calls[0][1]).not.toHaveProperty('apiKeyPrefix');
  });
});
