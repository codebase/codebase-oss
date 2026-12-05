/**
 * Credit Service — Unit Tests (Convex-only)
 *
 * Tests the billing engine via Convex: ensureUser, checkBuildAllowed,
 * debitCredits, getBalance.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock setup ──────────────────────────────────────────────────────

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();
const creditsApi = {
  ensureUser: 'credits.ensureUser',
  checkBuildAllowed: 'credits.checkBuildAllowed',
  reserveBuild: 'credits.reserveBuild',
  releaseBuild: 'credits.releaseBuild',
  debitCredits: 'credits.debitCredits',
  quoteBuildCredits: 'credits.quoteBuildCredits',
  getBalance: 'credits.getBalance',
  resetPeriod: 'credits.resetPeriod',
  upgradePlan: 'credits.upgradePlan',
};

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

// The service at services/creditService.js does:
//   import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))
// In Vitest's module resolver (CWD = web/backend), that relative path resolves
// to the virtual path '/convex/_generated/api.js'.  Use that exact ID here so
// the mock is looked up correctly when creditService calls getApi() at runtime.
vi.mock('/convex/_generated/api.js', () => ({
  api: {
    credits: creditsApi,
    modelPricing: { list: 'modelPricing.list' },
    plans: { list: 'plans.list' },
    usageLog: {
      append: 'usageLog.append',
      queryByUser: 'usageLog.queryByUser',
    },
  },
  internal: {
    credits: creditsApi,
    usageLog: {
      append: 'usageLog.append',
      queryByUser: 'usageLog.queryByUser',
    },
  },
}));

// ─── Import SUT ──────────────────────────────────────────────────────

import {
  ensureUser,
  checkBuildAllowed,
  debitCredits,
  getBalance,
  getUsageHistory,
  isCreditSystemAvailable,
  logUsage,
  releaseBuildReservation,
  quoteBuildCredits,
} from '../services/creditService.js';

// ─── Tests ───────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

describe('quoteBuildCredits', () => {
  it('only reads the authoritative retail quote without ensuring or debiting an account', async () => {
    mockConvexQuery.mockResolvedValueOnce({ credits: 165 });
    const segments = [{ model: 'd4f', inputTokens: 287715, outputTokens: 10274 }];
    expect(await quoteBuildCredits(segments)).toBe(165);
    expect(mockConvexQuery).toHaveBeenCalledWith('credits.quoteBuildCredits', { segments });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it.each([null, { credits: -1 }, { credits: NaN }, { credits: 1.5 }])('rejects an unavailable or invalid quote: %j', async result => {
    mockConvexQuery.mockResolvedValueOnce(result);
    await expect(quoteBuildCredits([])).rejects.toThrow('Credit quote unavailable');
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });
});

// ─────────────────────────────────────────────────────────────────────
// ensureUser
// ─────────────────────────────────────────────────────────────────────

describe('ensureUser', () => {
  it('should create/get user via Convex', async () => {
    mockConvexMutation.mockResolvedValueOnce({
      userId: 'user-1',
      planId: 'free',
      creditsRemaining: 50,
      periodStart: Date.now(),
      periodEnd: Date.now() + 30 * 24 * 60 * 60 * 1000,
    });

    const result = await ensureUser('user-1');

    expect(result.user_id).toBe('user-1');
    expect(result.plan_id).toBe('free');
    expect(result.credits_remaining).toBe(50);
  });

  it('should return free-tier defaults when Convex unavailable', async () => {
    mockConvexMutation.mockResolvedValueOnce(null);

    const result = await ensureUser('user-1');

    expect(result.user_id).toBe('user-1');
    expect(result.plan_id).toBe('free');
    expect(result.credits_remaining).toBe(1000);
    expect(result).not.toHaveProperty('any_builds_remaining');
  });
});

// ─────────────────────────────────────────────────────────────────────
// checkBuildAllowed
// ─────────────────────────────────────────────────────────────────────

describe('checkBuildAllowed', () => {
  it('should allow build via Convex', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      allowed: true,
      creditsRemaining: 50,
    });

    const result = await checkBuildAllowed('user-1', 'MiniMax-M2.7');

    expect(result.allowed).toBe(true);
    expect(mockConvexMutation).toHaveBeenCalledWith('credits.ensureUser', { userId: 'user-1' });
  });

  it('marks coding-agent checks as inference usage', async () => {
    mockConvexQuery.mockResolvedValueOnce({ allowed: true });

    await checkBuildAllowed('user-1', 'cheap-model', { usageKind: 'inference' });

    expect(mockConvexQuery).toHaveBeenCalledWith('credits.checkBuildAllowed', {
      userId: 'user-1',
      modelId: 'cheap-model',
      usageKind: 'inference',
    });
  });

  it('marks new-project preflights as prospective', async () => {
    mockConvexQuery.mockResolvedValueOnce({ allowed: true });

    await checkBuildAllowed('user-1', 'cheap-model', { prospectiveProject: true });

    expect(mockConvexQuery).toHaveBeenCalledWith('credits.checkBuildAllowed', {
      userId: 'user-1',
      modelId: 'cheap-model',
      prospectiveProject: true,
    });
  });

  it('should auto-reset expired period', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      needsReset: true,
    });
    mockConvexMutation.mockResolvedValueOnce({}); // resetPeriod

    const result = await checkBuildAllowed('user-1', 'MiniMax-M2.7');

    expect(result.allowed).toBe(true);
    expect(mockConvexMutation).toHaveBeenCalledWith('credits.resetPeriod', { userId: 'user-1' });
  });

  it('reserves an in-flight slot atomically when a session id is given (T1.8)', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({}) // ensureUser
      .mockResolvedValueOnce({ allowed: true, creditsRemaining: 10 }); // reserveBuild

    const result = await checkBuildAllowed('user-1', 'cheap-model', { reserveSessionId: 'session-9' });

    expect(result.allowed).toBe(true);
    expect(mockConvexMutation).toHaveBeenCalledWith('credits.reserveBuild', {
      userId: 'user-1',
      modelId: 'cheap-model',
      sessionId: 'session-9',
    });
    expect(mockConvexQuery).not.toHaveBeenCalledWith('credits.checkBuildAllowed', expect.anything());
  });

  it('re-reserves after an expired period is reset', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({}) // ensureUser
      .mockResolvedValueOnce({ needsReset: true }) // reserveBuild
      .mockResolvedValueOnce({ reset: true }) // resetPeriod
      .mockResolvedValueOnce({ allowed: true }); // reserveBuild again

    const result = await checkBuildAllowed('user-1', 'cheap-model', { reserveSessionId: 'session-9' });

    expect(result.allowed).toBe(true);
    expect(mockConvexMutation.mock.calls.filter((c) => c[0] === 'credits.reserveBuild')).toHaveLength(2);
  });

  it('releases a reservation', async () => {
    mockConvexMutation.mockResolvedValueOnce({ released: true });
    await releaseBuildReservation('user-1', 'session-9');
    expect(mockConvexMutation).toHaveBeenCalledWith('credits.releaseBuild', { userId: 'user-1', sessionId: 'session-9' });
  });

  it('should allow build when Convex unavailable (lenient via defaults)', async () => {
    mockConvexQuery.mockResolvedValueOnce(null);
    mockConvexMutation.mockResolvedValueOnce(null); // ensureUser returns defaults

    const result = await checkBuildAllowed('user-1', 'MiniMax-M2.7');

    // System should be lenient — allow build via defaults
    expect(result.allowed).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────
// debitCredits
// ─────────────────────────────────────────────────────────────────────

describe('debitCredits', () => {
  it('should debit via Convex and return cost', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({ userId: 'user-1' })
      .mockResolvedValueOnce({
        costMicrodollars: 150,
        creditsCharged: 1,
      });

    const result = await debitCredits('user-1', {
      model: 'test',
      inputTokens: 100,
      outputTokens: 50,
    });

    expect(result.costMicrodollars).toBe(150);
    expect(result.creditsCharged).toBe(1);
    expect(mockConvexMutation).toHaveBeenLastCalledWith('credits.debitCredits', {
      userId: 'user-1',
      model: 'test',
      inputTokens: 100,
      cachedInputTokens: 0,
      outputTokens: 50,
      inputTokensIncludeCached: true,
      chargeCredits: true,
    });
  });

  it('should forward a waived credit debit while preserving cost accounting', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({ userId: 'user-1' })
      .mockResolvedValueOnce({ costMicrodollars: 150, creditsCharged: 0 });

    const result = await debitCredits('user-1', {
      model: 'test',
      inputTokens: 100,
      outputTokens: 50,
      chargeCredits: false,
    });

    expect(result).toEqual({ costMicrodollars: 150, creditsCharged: 0 });
    expect(mockConvexMutation).toHaveBeenLastCalledWith('credits.debitCredits', {
      userId: 'user-1',
      model: 'test',
      inputTokens: 100,
      cachedInputTokens: 0,
      outputTokens: 50,
      inputTokensIncludeCached: true,
      chargeCredits: false,
    });
  });

  it('forwards the debit idempotency key', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({ userId: 'user-1' })
      .mockResolvedValueOnce({ costMicrodollars: 1, creditsCharged: 1 });

    await debitCredits('user-1', { model: 'test', inputTokens: 1, outputTokens: 1, debitKey: 'build:s:1:0:test' });

    expect(mockConvexMutation).toHaveBeenLastCalledWith('credits.debitCredits', expect.objectContaining({
      debitKey: 'build:s:1:0:test',
    }));
  });

  it('forwards an explicit zero provider expense without changing token billing', async () => {
    mockConvexMutation.mockResolvedValueOnce({ userId: 'user-1' }).mockResolvedValueOnce({ costMicrodollars: 0, creditsCharged: 1 });
    await debitCredits('user-1', { model: 'test', inputTokens: 100, outputTokens: 1, providerCostMicrodollars: 0 });
    expect(mockConvexMutation).toHaveBeenLastCalledWith('credits.debitCredits', expect.objectContaining({
      inputTokens: 100, outputTokens: 1, providerCostMicrodollars: 0, chargeCredits: true,
    }));
  });

  it('forwards cached-token counts and provider input semantics', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({ userId: 'user-1' })
      .mockResolvedValueOnce({ costMicrodollars: 68_000, creditsCharged: 50 });

    await debitCredits('user-1', {
      model: 'cached-model',
      inputTokens: 200_000,
      cachedInputTokens: 800_000,
      outputTokens: 100_000,
      inputTokensIncludeCached: false,
    });

    expect(mockConvexMutation).toHaveBeenLastCalledWith('credits.debitCredits', {
      userId: 'user-1',
      model: 'cached-model',
      inputTokens: 200_000,
      cachedInputTokens: 800_000,
      outputTokens: 100_000,
      inputTokensIncludeCached: false,
      chargeCredits: true,
    });
  });

  it('forwards the API key that started the build so its budget accrues', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({ userId: 'user-1' })
      .mockResolvedValueOnce({ costMicrodollars: 150, creditsCharged: 1 });

    await debitCredits('user-1', {
      model: 'test',
      inputTokens: 100,
      outputTokens: 50,
      apiKeyPrefix: 'cb_live_abcd',
    });

    expect(mockConvexMutation).toHaveBeenLastCalledWith('credits.debitCredits', expect.objectContaining({
      userId: 'user-1',
      apiKeyPrefix: 'cb_live_abcd',
    }));
  });

  it('should return zero cost when Convex unavailable', async () => {
    mockConvexMutation
      .mockResolvedValueOnce({ userId: 'user-1' })
      .mockResolvedValueOnce(null);

    const result = await debitCredits('user-1', {
      model: 'test',
      inputTokens: 100,
      outputTokens: 50,
    });

    expect(result.costMicrodollars).toBe(0);
    expect(result.creditsCharged).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────
// getBalance
// ─────────────────────────────────────────────────────────────────────

describe('getBalance', () => {
  it('should return balance from Convex', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'user-1',
      planId: 'free',
      planName: 'Free',
      creditsRemaining: 50,
    });

    const result = await getBalance('user-1');

    expect(result.userId).toBe('user-1');
    expect(result.planId).toBe('free');
    expect(mockConvexMutation).toHaveBeenCalledWith('credits.ensureUser', { userId: 'user-1' });
    expect(result.monthlyCredits).toBe(1000);
    expect(result.plan).toMatchObject({ name: 'Free', monthlyCredits: 1000 });
  });

  it('should return free-tier defaults when Convex unavailable', async () => {
    mockConvexQuery.mockResolvedValueOnce(null);

    const result = await getBalance('user-1');

    expect(result.planId).toBe('free');
    expect(result.monthlyCredits).toBe(1000);
    expect(result.creditsRemaining).toBe(1000);
    expect(result.plan).toMatchObject({ name: 'Free', monthlyCredits: 1000 });
  });

  it('should fill missing plan allowance from defaults', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'user-1',
      planId: 'free',
      planName: 'Free',
      creditsRemaining: 41,
      plan: null,
    });

    const result = await getBalance('user-1');

    expect(result.monthlyCredits).toBe(1000);
    expect(result.plan).toMatchObject({ name: 'Free', monthlyCredits: 1000 });
    expect(result.plan).not.toHaveProperty('anyModelBuilds');
    expect(result).not.toHaveProperty('anyBuildsRemaining');
  });
});

describe('getUsageHistory', () => {
  it('forwards pagination and returns CLI billing details', async () => {
    mockConvexQuery.mockResolvedValueOnce([{
      userId: 'user-1',
      sessionId: 'cli:request-1',
      model: 'qwen-inhouse',
      provider: 'codebase-qwen',
      inputTokens: 12_000,
      cachedInputTokens: 9_000,
      outputTokens: 800,
      costMicrodollars: 120,
      creditsCharged: 1,
      buildType: 'cli-inference',
      isCheapModel: true,
      buildOutcome: 'success',
      timestamp: 1_787_453_610_413,
    }]);

    const rows = await getUsageHistory('user-1', { limit: 10, offset: 20 });

    expect(mockConvexQuery).toHaveBeenCalledWith('usageLog.queryByUser', {
      userId: 'user-1',
      limit: 10,
      offset: 20,
    });
    expect(rows).toEqual([expect.objectContaining({
      session_id: 'cli:request-1',
      cached_input_tokens: 9_000,
      build_outcome: 'success',
    })]);
    expect(rows[0]).not.toHaveProperty('turn_pool');
  });
});

// ─────────────────────────────────────────────────────────────────────
// logUsage
// ─────────────────────────────────────────────────────────────────────

describe('logUsage', () => {
  it('should log via Convex mutation', async () => {
    mockConvexMutation.mockResolvedValueOnce(undefined);

    await logUsage('user-1', 'sess-1', {
      model: 'test',
      provider: 'zai',
      inputTokens: 100,
      outputTokens: 50,
      costMicrodollars: 150,
      creditsCharged: 1,
      buildType: 'initial',
      isCheap: true,
    });

    expect(mockConvexMutation).toHaveBeenCalledWith(
      'usageLog.append',
      expect.objectContaining({ userId: 'user-1', sessionId: 'sess-1', model: 'test' }),
    );
  });

  it('forwards buildOutcome and drops retired turn fields', async () => {
    mockConvexMutation.mockResolvedValueOnce(undefined);

    await logUsage('user-1', 'sess-1', {
      model: 'test',
      provider: 'zai',
      inputTokens: 100,
      outputTokens: 50,
      costMicrodollars: 150,
      creditsCharged: 1,
      buildType: 'initial',
      isCheap: true,
      buildOutcome: 'qa_failed',
      turnCharged: false,
      turnPool: 'cheap',
    });

    expect(mockConvexMutation).toHaveBeenCalledWith(
      'usageLog.append',
      expect.objectContaining({ buildOutcome: 'qa_failed' }),
    );
    const payload = mockConvexMutation.mock.calls[0][1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('turnCharged');
    expect(payload).not.toHaveProperty('turnPool');
  });

  it('should forward structured build receipt fields', async () => {
    mockConvexMutation.mockResolvedValueOnce(undefined);

    await logUsage('anon_1', 'sess-1', {
      model: 'd4f',
      provider: 'codebase',
      inputTokens: 100,
      outputTokens: 50,
      cachedInputTokens: 25,
      cacheWriteInputTokens: 10,
      costMicrodollars: 3,
      creditsCharged: 0,
      buildType: 'initial',
      isCheap: true,
      startedAt: 1000,
      finishedAt: 2500,
      durationMs: 1500,
      phaseTimings: [{ phase: 'review', durationMs: 300 }],
      review: { verdict: 'PASS', durationMs: 300 },
      governor: { totalNudges: 1 },
      fileCount: 6,
      toolCallCount: 12,
      turnCount: 4,
    });

    expect(mockConvexMutation).toHaveBeenCalledWith(
      'usageLog.append',
      expect.objectContaining({
        cachedInputTokens: 25,
        cacheWriteInputTokens: 10,
        startedAt: 1000,
        finishedAt: 2500,
        durationMs: 1500,
        phaseTimings: [{ phase: 'review', durationMs: 300 }],
        review: { verdict: 'PASS', durationMs: 300 },
        governor: { totalNudges: 1 },
        fileCount: 6,
        toolCallCount: 12,
        turnCount: 4,
      }),
    );
  });

  it('should omit buildOutcome/turnCharged for legacy callers', async () => {
    mockConvexMutation.mockResolvedValueOnce(undefined);

    await logUsage('user-1', 'sess-1', {
      model: 'test',
      provider: 'zai',
      inputTokens: 100,
      outputTokens: 50,
      costMicrodollars: 150,
      creditsCharged: 1,
      buildType: 'initial',
      isCheap: true,
    });

    const payload = mockConvexMutation.mock.calls[0][1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('buildOutcome');
    expect(payload).not.toHaveProperty('turnCharged');
  });
});

// ─────────────────────────────────────────────────────────────────────
// isCreditSystemAvailable
// ─────────────────────────────────────────────────────────────────────

describe('isCreditSystemAvailable', () => {
  it('should return true when Convex has plans', async () => {
    mockConvexQuery.mockResolvedValueOnce([{ id: 'free' }]);

    const result = await isCreditSystemAvailable();

    expect(result).toBe(true);
  });

  it('throws when a configured Convex is unreachable, so callers cannot mistake an outage for "billing off"', async () => {
    mockConvexQuery.mockRejectedValueOnce(new Error('unavailable'));

    await expect(isCreditSystemAvailable()).rejects.toThrow('unavailable');
  });

  it('returns false when Convex is not configured or plans are not seeded', async () => {
    mockConvexQuery.mockResolvedValueOnce(null);
    expect(await isCreditSystemAvailable()).toBe(false);
    mockConvexQuery.mockResolvedValueOnce([]);
    expect(await isCreditSystemAvailable()).toBe(false);
  });
});
