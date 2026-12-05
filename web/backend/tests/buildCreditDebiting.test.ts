import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { debitBuildCredits } from '../agent/build/creditDebiting.js';

function createServices() {
  const services = {
    debitCredits: vi.fn().mockResolvedValue({ costMicrodollars: 42, creditsCharged: 1 }),
    logUsage: vi.fn().mockResolvedValue(undefined),
    getBalance: vi.fn().mockResolvedValue({ creditsRemaining: 49 }),
    settleBuildUsage: vi.fn(),
  };
  // Project the atomic RPC's segment and history inputs onto the existing
  // pricing assertions. Transaction rollback is exercised in Convex tests.
  services.settleBuildUsage.mockImplementation(async (userId, args) => {
    const segments = [];
    for (const [index, segment] of args.segments.entries()) segments.push({
      ...await services.debitCredits(userId, { ...segment, chargeCredits: args.chargeCredits,
        debitKey: `${args.debitKey}:${index}:${segment.model}`,
        ...(args.apiKeyPrefix ? { apiKeyPrefix: args.apiKeyPrefix } : {}) }),
      model: segment.model,
    });
    const costMicrodollars = segments.reduce((sum, value) => sum + value.costMicrodollars, 0);
    const creditsCharged = segments.reduce((sum, value) => sum + value.creditsCharged, 0);
    const { sessionId, ...entry } = args.usageLog;
    await services.logUsage(userId, sessionId, { ...entry, costMicrodollars, creditsCharged,
      ...(entry.routing ? { routing: { ...entry.routing, costMicrodollars } } : {}) });
    return { costMicrodollars, creditsCharged, segments };
  });
  return services;
}

function createSession(overrides = {}) {
  return {
    userId: 'user-1',
    sessionId: 'session-1',
    scaffoldId: 'scaffold-react',
    _buildTokens: { input: 1000, output: 500, cachedInput: 250 },
    ...overrides,
  };
}

function createOptions(services = createServices()) {
  return {
    services,
    resolveModelFn: () => ({ provider: 'test-provider', model: { costTier: 'cheap' } }),
    log: { info: vi.fn(), warn: vi.fn() },
  };
}

describe('debitBuildCredits', () => {
  it('does not invent a final charge when atomic settlement cannot be confirmed', async () => {
    const services = createServices();
    services.logUsage.mockRejectedValueOnce(new Error('usage log unavailable'));
    const sendAll = vi.fn();
    await debitBuildCredits(createSession(), 'd4f', false, sendAll, true,
      { outcome: 'success', consumeTurn: true }, createOptions(services));
    expect(sendAll).not.toHaveBeenCalledWith('credits-progress', expect.objectContaining({ final: true }));
    expect(sendAll).toHaveBeenCalledWith('credits-updated', expect.objectContaining({ settlementPending: true }));
  });

  it('skips debits but still records telemetry when the credit system is disabled', async () => {
    const services = createServices();

    await debitBuildCredits(
      createSession(),
      'MiniMax-M2.7',
      false,
      vi.fn(),
      false,
      { outcome: 'success', consumeTurn: true },
      createOptions(services),
    );

    expect(services.debitCredits).not.toHaveBeenCalled();
    expect(services.logUsage).toHaveBeenCalledWith('user-1', 'session-1', expect.objectContaining({
      buildOutcome: 'success',
      creditsCharged: 0,
    }));
  });

  it('records anonymous build telemetry without debiting or reading a balance', async () => {
    const services = createServices();
    const sendAll = vi.fn();

    await debitBuildCredits(
      createSession({
        userId: 'anon_browser-1',
        buildStartedAt: 1000,
        _buildTokens: { input: 2000, output: 500, cachedInput: 1000 },
        _reviewMetrics: { durationMs: 250, verdict: 'PASS' },
        _governorSummary: { totalNudges: 1 },
        _buildFileCount: 6,
      }),
      'MiniMax-M2.7',
      false,
      sendAll,
      true,
      { outcome: 'success', consumeTurn: true },
      createOptions(services),
    );

    expect(services.debitCredits).not.toHaveBeenCalled();
    expect(services.getBalance).not.toHaveBeenCalled();
    expect(sendAll).not.toHaveBeenCalledWith('credits-updated', expect.anything());
    expect(services.logUsage).toHaveBeenCalledWith('anon_browser-1', 'session-1', expect.objectContaining({
      cachedInputTokens: 1000,
      creditsCharged: 0,
      fileCount: 6,
      review: { durationMs: 250, verdict: 'PASS' },
      governor: { totalNudges: 1 },
    }));
  });

  it('records the billed outcome on the build run for the terminal status', async () => {
    const session: any = createSession();
    await debitBuildCredits(
      session,
      'MiniMax-M2.7',
      false,
      vi.fn(),
      true,
      { outcome: 'incomplete', consumeTurn: false },
      createOptions(),
    );
    expect(session._buildOutcome).toBe('incomplete');
  });

  it('charges token credits for QA-passed builds and records no turn pool', async () => {
    const services = createServices();
    const sendAll = vi.fn();
    const session = createSession({
      currentRoutingReceipt: {
        routerMode: 'shadow',
        selectedModel: 'MiniMax-M2.7',
      },
    });

    await debitBuildCredits(
      session,
      'MiniMax-M2.7',
      false,
      sendAll,
      true,
      { outcome: 'success', consumeTurn: true },
      createOptions(services),
    );

    expect(services.debitCredits).toHaveBeenCalledWith('user-1', {
      model: 'MiniMax-M2.7',
      inputTokens: 1000,
      cachedInputTokens: 250,
      outputTokens: 500,
      inputTokensIncludeCached: true,
      chargeCredits: true,
      debitKey: expect.stringMatching(/^build:session-1:/),
    });
    expect(services.logUsage).toHaveBeenCalledWith('user-1', 'session-1', expect.objectContaining({
      buildOutcome: 'success',
      buildType: 'initial',
      creditsCharged: 1,
      isCheap: true,
      routing: expect.objectContaining({
        qaResult: 'PASS',
        buildOutcome: 'success',
        inputTokens: 1000,
        outputTokens: 500,
        cachedInputTokens: 250,
        costMicrodollars: 42,
      }),
    }));
    expect(sendAll).toHaveBeenCalledWith('credits-updated', { creditsCharged: 1, creditsRemaining: 49 });
    const logged = services.logUsage.mock.calls[0][2];
    expect(logged).not.toHaveProperty('turnCharged');
    expect(logged).not.toHaveProperty('turnPool');
    expect(session.currentRoutingReceipt).toMatchObject({
      qaResult: 'PASS',
      inputTokens: 1000,
      outputTokens: 500,
      costMicrodollars: 42,
    });
    expect(session._buildTokens).toBeNull();
  });

  it('waives token credits for failed build outcomes', async () => {
    const services = createServices();
    services.debitCredits.mockResolvedValue({ costMicrodollars: 42, creditsCharged: 0 });

    await debitBuildCredits(
      createSession({
        currentRoutingReceipt: {
          routerMode: 'shadow',
          selectedModel: 'MiniMax-M2.7',
        },
      }),
      'MiniMax-M2.7',
      true,
      vi.fn(),
      true,
      { outcome: 'qa_failed', consumeTurn: false },
      createOptions(services),
    );

    expect(services.debitCredits).toHaveBeenCalledWith('user-1', {
      model: 'MiniMax-M2.7',
      inputTokens: 1000,
      cachedInputTokens: 250,
      outputTokens: 500,
      inputTokensIncludeCached: true,
      chargeCredits: false,
      debitKey: expect.stringMatching(/^build:session-1:/),
    });
    expect(services.logUsage).toHaveBeenCalledWith('user-1', 'session-1', expect.objectContaining({
      buildOutcome: 'qa_failed',
      buildType: 'follow_up',
      costMicrodollars: 42,
      creditsCharged: 0,
      routing: expect.objectContaining({
        qaResult: 'FAIL',
        buildOutcome: 'qa_failed',
      }),
    }));
  });
});

describe('billing correctness (audit A5)', () => {
  it('prices with the model that actually served the build', async () => {
    const services = createServices();
    const resolveModelFn = vi.fn(() => ({ provider: 'deepseek', model: { costTier: 'premium' }, protocol: 'openai' }));

    await debitBuildCredits(
      createSession({
        currentRoutingReceipt: { actualModel: 'deepseek-v4-pro' },
      }),
      'q27fp8', // routed cheap model — recovery escalated mid-build
      false,
      vi.fn(),
      true,
      { outcome: 'success', consumeTurn: true },
      { services, resolveModelFn, log: { info: vi.fn(), warn: vi.fn() } },
    );

    expect(resolveModelFn).toHaveBeenCalledWith('deepseek-v4-pro');
    expect(services.debitCredits).toHaveBeenCalledWith('user-1', expect.objectContaining({ model: 'deepseek-v4-pro' }));
    expect(services.logUsage).toHaveBeenCalledWith('user-1', 'session-1', expect.objectContaining({ model: 'deepseek-v4-pro' }));
  });

  it('prices each model segment at its own card when the build ran on more than one model (H2)', async () => {
    const services = createServices();
    services.debitCredits = vi.fn()
      .mockResolvedValueOnce({ costMicrodollars: 1_000, creditsCharged: 2 })
      .mockResolvedValueOnce({ costMicrodollars: 9_000, creditsCharged: 14 });
    const resolveModelFn = vi.fn((model) => model === 'deepseek-v4-pro'
      ? { provider: 'deepseek', model: { costTier: 'premium' }, protocol: 'openai' }
      : { provider: 'codebase', model: { costTier: 'cheap' }, protocol: 'openai' });
    const sendAll = vi.fn();

    await debitBuildCredits(
      createSession({
        currentRoutingReceipt: { actualModel: 'deepseek-v4-pro' },
        _buildTokens: {
          input: 30_000, output: 3_000, cachedInput: 5_000,
          byModel: {
            d4f: { input: 20_000, output: 1_000, cachedInput: 5_000 },
            'deepseek-v4-pro': { input: 10_000, output: 2_000, cachedInput: 0 },
          },
        },
      }),
      'd4f',
      false,
      sendAll,
      true,
      { outcome: 'success', consumeTurn: true },
      { services, resolveModelFn, log: { info: vi.fn(), warn: vi.fn() } },
    );

    expect(services.debitCredits).toHaveBeenCalledTimes(2);
    expect(services.debitCredits).toHaveBeenCalledWith('user-1', expect.objectContaining({
      model: 'd4f', inputTokens: 20_000, cachedInputTokens: 5_000, outputTokens: 1_000,
    }));
    expect(services.debitCredits).toHaveBeenCalledWith('user-1', expect.objectContaining({
      model: 'deepseek-v4-pro', inputTokens: 10_000, cachedInputTokens: 0, outputTokens: 2_000,
    }));
    // Cost and credits are the sum over segments; the ledger keeps the split.
    expect(services.logUsage).toHaveBeenCalledWith('user-1', 'session-1', expect.objectContaining({
      model: 'deepseek-v4-pro',
      inputTokens: 30_000,
      outputTokens: 3_000,
      costMicrodollars: 10_000,
      creditsCharged: 16,
      routing: expect.objectContaining({
        tokensByModel: {
          d4f: { input: 20_000, output: 1_000, cachedInput: 5_000 },
          'deepseek-v4-pro': { input: 10_000, output: 2_000, cachedInput: 0 },
        },
      }),
    }));
    expect(sendAll).toHaveBeenCalledWith('credits-updated', expect.objectContaining({ creditsCharged: 16 }));
  });

  it('releases the admission reservation once the build settles, on every outcome (T1.8)', async () => {
    for (const outcome of [
      { outcome: 'success', consumeTurn: true },
      { outcome: 'qa_failed', consumeTurn: false },
      { outcome: 'cancelled', consumeTurn: false },
    ]) {
      const services = { ...createServices(), releaseBuildReservation: vi.fn().mockResolvedValue(undefined) };
      const session = createSession({ _buildReserved: true });

      await debitBuildCredits(session, 'd4f', false, vi.fn(), true, outcome, createOptions(services));

      expect(services.releaseBuildReservation).toHaveBeenCalledWith('user-1', 'session-1');
      expect(session._buildReserved).toBe(false);
    }
  });

  it('does not release when nothing was reserved (anonymous or billing off)', async () => {
    const services = { ...createServices(), releaseBuildReservation: vi.fn() };
    await debitBuildCredits(createSession(), 'd4f', false, vi.fn(), true, { outcome: 'success', consumeTurn: true }, createOptions(services));
    expect(services.releaseBuildReservation).not.toHaveBeenCalled();
  });

  it('pages and reports to Sentry when a charge fails, and stays non-fatal (T1.6)', async () => {
    const services = Object.assign(createServices(), {
      debitCredits: vi.fn().mockRejectedValue(new Error('convex unavailable')),
      sendOpsAlert: vi.fn().mockResolvedValue({ sent: true }),
      captureError: vi.fn(),
    });

    await debitBuildCredits(createSession(), 'd4f', false, vi.fn(), true, { outcome: 'success', consumeTurn: true }, createOptions(services));

    expect(services.captureError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ surface: 'credit_debit', stage: 'credits' }));
    expect(services.sendOpsAlert).toHaveBeenCalledWith(expect.objectContaining({ code: 'credit-debit-failed', severity: 'critical' }));
    // Do not append a second zero-charge row after a possibly committed RPC.
    expect(services.logUsage).not.toHaveBeenCalled();
  });

  it('alerts when a build was billed at the fallback rate for an unpriced model', async () => {
    const services = Object.assign(createServices(), {
      debitCredits: vi.fn().mockResolvedValue({ costMicrodollars: 5, creditsCharged: 9, pricingFallback: true }),
      sendOpsAlert: vi.fn().mockResolvedValue({ sent: true }),
      captureError: vi.fn(),
    });
    await debitBuildCredits(createSession(), 'mystery', false, vi.fn(), true, { outcome: 'success', consumeTurn: true }, createOptions(services));
    expect(services.sendOpsAlert).toHaveBeenCalledWith(expect.objectContaining({ code: 'model-pricing-missing', severity: 'warning' }));
  });

  it('does not page for anonymous or billing-disabled builds', async () => {
    const services = { ...createServices(), debitCredits: vi.fn().mockRejectedValue(new Error('x')), sendOpsAlert: vi.fn(), captureError: vi.fn() };
    await debitBuildCredits(createSession(), 'd4f', false, vi.fn(), false, { outcome: 'success', consumeTurn: true }, createOptions(services));
    expect(services.sendOpsAlert).not.toHaveBeenCalled();
  });

  it('keys each segment debit to the build so a retried mutation cannot charge twice', async () => {
    const services = createServices();
    await debitBuildCredits(
      createSession({
        buildStartedAt: 1234,
        _buildTokens: {
          input: 30, output: 3, cachedInput: 0,
          byModel: { a: { input: 20, output: 1, cachedInput: 0 }, b: { input: 10, output: 2, cachedInput: 0 } },
        },
      }),
      'a', false, vi.fn(), true,
      { outcome: 'success', consumeTurn: true },
      createOptions(services),
    );
    const keys = services.debitCredits.mock.calls.map((c: any[]) => c[1].debitKey);
    expect(keys).toEqual(['build:session-1:1234:0:a', 'build:session-1:1234:1:b']);
  });

  it('suppresses a second debit for the same build', async () => {
    const services = createServices();
    const session = createSession();
    const args = [
      session, 'q27fp8', false, vi.fn(), true,
      { outcome: 'success', consumeTurn: true },
      createOptions(services),
    ] as const;

    await debitBuildCredits(...args);
    // The salvage error path used to debit again with nulled accumulators,
    // zeroing the persisted receipt and double-logging usage.
    await debitBuildCredits(...args);

    expect(services.debitCredits).toHaveBeenCalledTimes(1);
    expect(services.logUsage).toHaveBeenCalledTimes(1);
    expect(services.settleBuildUsage).toHaveBeenCalledTimes(1);
  });
});
