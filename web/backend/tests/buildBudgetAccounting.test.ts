import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentEvent } from '../agent/agentLoop.js';
import { processAgentEvents } from '../agent/buildEventProcessor.js';
import { debitBuildCredits } from '../agent/build/creditDebiting.js';
import { releaseKeyBudget, reserveKeyBudget } from '../lib/apiKeyBudget.js';

vi.mock('../lib/env.js', async (importOriginal) => {
  const original = await importOriginal<any>();
  return { ...original, env: { ...original.env, BUILD_COST_CAP_USD: 1.5 } };
});

function buildSession() {
  return {
    sessionId: 'budget-model-switch',
    userId: 'budget-owner',
    model: 'd4f',
    currentRoutingReceipt: { actualModel: 'd4f' },
    _buildTokens: { input: 0, output: 0, cachedInput: 0 },
    conversation: { getStats: () => ({ estimatedTokens: 0 }) },
    abortController: new AbortController(),
  } as any;
}

async function usageTurn(session: any, model: string, input: number, output: number, sendAll = vi.fn()) {
  session.currentRoutingReceipt.actualModel = model;
  async function* loop() {
    yield { type: AgentEvent.USAGE, usage: { prompt_tokens: input, completion_tokens: output } };
    yield { type: AgentEvent.DONE, reason: 'complete' };
  }
  await processAgentEvents(loop(), { session, sendAll, actionLog: [], quoteCredits: async (segments: any[]) => (
    segments.reduce((sum, segment) => sum + Math.ceil((segment.inputTokens * (segment.model === 'd4f' ? 0.5 : 2)
      + segment.outputTokens * (segment.model === 'd4f' ? 2 : 6)) / 1000), 0)
  ) });
  return sendAll;
}

describe('live budget prices each model segment', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps the QFN dashboard recovery below the cap and agrees with final accounting', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-29T14:47:18Z'));
    const session = buildSession();
    const sendAll = vi.fn();
    await usageTurn(session, 'd4f', 2_819_239, 76_082, sendAll);
    await usageTurn(session, 'deepseek-v4-pro', 19_089, 208, sendAll);

    expect(session.abortController.signal.aborted).toBe(false);
    expect(sendAll.mock.calls.filter(([type]) => type === 'credits-progress').map(([, payload]) => payload.creditsSpent))
      .toEqual([1562, 1602]);

    // The terminal path already prices per model; live accounting must match.
    await debitBuildCredits(session, 'd4f', false, vi.fn(), false, undefined, {
      services: { logUsage: vi.fn().mockResolvedValue(undefined) },
    });
    expect(session.currentRoutingReceipt.costMicrodollars).toBe(91_100);
  });

  it('does not forget expensive work when the next stream is cheap', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-29T14:47:18Z'));
    const session = buildSession();
    const sendAll = vi.fn();
    await usageTurn(session, 'deepseek-v4-pro', 2_000_000, 0, sendAll);
    expect(session.abortController.signal.aborted).toBe(false); // $1.32
    await usageTurn(session, 'd4f', 8_000_000, 0, sendAll); // + $0.20
    expect(session.abortCause?.code).toBe('budget-exceeded');
    expect(sendAll).toHaveBeenCalledWith('token-usage', expect.any(Object));
    expect(sendAll.mock.calls.filter(([type]) => type === 'credits-progress').at(-1)?.[1].creditsSpent).toBe(8000);
  });

  it('still stops genuinely expensive cloud repair', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-29T14:47:18Z'));
    const session = buildSession();
    await usageTurn(session, 'd4f', 1_000_000, 0);
    await usageTurn(session, 'deepseek-v4-pro', 3_000_000, 0);
    expect(session.abortCause?.code).toBe('budget-exceeded');
  });

  it('counts fallback-only spend across model switches without repricing old tokens', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-29T14:47:18Z'));
    const session = buildSession();
    await usageTurn(session, 'd4f', 10_000_000, 0); // $0.25, before fallback
    session.currentRoutingReceipt.providerFallback = { fromModel: 'd4f', toModel: 'deepseek-v4-pro' };
    await usageTurn(session, 'deepseek-v4-pro', 1_000_000, 0); // $0.66 after fallback
    expect(session.abortController.signal.aborted).toBe(false);
    await usageTurn(session, 'd4f', 4_000_000, 0); // + $0.10: fallback cap, not total cap
    expect(session.currentRoutingReceipt.fallbackTokenBaseline.byModel.d4f.input).toBe(10_000_000);
    expect(session.abortCause?.message).toContain('backup provider reached its $0.75');
  });

  it('uses segmented cost for the API-key estimate and still enforces its limit', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-29T14:47:18Z'));
    const session = buildSession();
    const reservation = reserveKeyBudget({ prefix: 'budget-accounting-test', budgetCredits: 200, creditsSpent: 0 }).reservation;
    session.apiKeyBudget = reservation;
    try {
      await usageTurn(session, 'd4f', 2_819_239, 76_082);
      await usageTurn(session, 'deepseek-v4-pro', 19_089, 208);
      expect(session.abortController.signal.aborted).toBe(false);
      expect(reservation.estimateCredits).toBe(137);
      await usageTurn(session, 'deepseek-v4-pro', 100_000, 0);
      expect(session.abortCause?.code).toBe('key-budget-exhausted');
    } finally {
      releaseKeyBudget(null, reservation);
    }
  });
});

describe('usage is priced by the model that served it', () => {
  it('does not show a paid estimate for an anonymous free build', async () => {
    const session = buildSession();
    session.userId = 'anon_browser';
    const quoteCredits = vi.fn();
    const sendAll = vi.fn();
    async function* loop() {
      yield { type: AgentEvent.USAGE, usage: { prompt_tokens: 1000, completion_tokens: 10 } };
      yield { type: AgentEvent.DONE, reason: 'complete' };
    }
    await processAgentEvents(loop(), { session, sendAll, actionLog: [], quoteCredits });
    expect(quoteCredits).not.toHaveBeenCalled();
    expect(sendAll).toHaveBeenCalledWith('credits-progress', { creditsSpent: 0, estimated: true });
  });

  it('uses a retail quote for display without waiting for it to finish the build', async () => {
    const session = buildSession();
    let resolveQuote!: (credits: number) => void;
    const quoteCredits = vi.fn(() => new Promise<number>(resolve => { resolveQuote = resolve; }));
    const sendAll = vi.fn();
    async function* loop() {
      yield { type: AgentEvent.USAGE, usage: { prompt_tokens: 287715, completion_tokens: 10274 } };
      yield { type: AgentEvent.DONE, reason: 'complete' };
    }
    await processAgentEvents(loop(), { session, sendAll, actionLog: [], quoteCredits });
    expect(quoteCredits).toHaveBeenCalledWith([expect.objectContaining({ model: 'd4f', inputTokens: 287715, outputTokens: 10274 })]);
    resolveQuote(165);
    await vi.waitFor(() => expect(sendAll).toHaveBeenCalledWith('credits-progress', { creditsSpent: 165, estimated: true }));
  });

  it('does not let a quote arriving after settlement replace the actual debit', async () => {
    const session = buildSession();
    let resolveQuote!: (credits: number) => void;
    const quoteCredits = () => new Promise<number>(resolve => { resolveQuote = resolve; });
    const sendAll = vi.fn();
    async function* loop() {
      yield { type: AgentEvent.USAGE, usage: { prompt_tokens: 1000, completion_tokens: 10 } };
      yield { type: AgentEvent.DONE, reason: 'complete' };
    }
    await processAgentEvents(loop(), { session, sendAll, actionLog: [], quoteCredits });
    await debitBuildCredits(session, 'd4f', false, sendAll, false, undefined, {
      services: { logUsage: vi.fn().mockResolvedValue(undefined) },
    });
    resolveQuote(165);
    await Promise.resolve();
    await Promise.resolve();
    expect(sendAll.mock.calls.filter(([type]) => type === 'credits-progress'))
      .toEqual([['credits-progress', { creditsSpent: 0, final: true }]]);
  });

  it('keeps pricing outages nonblocking and hides an unavailable estimate', async () => {
    const session = buildSession();
    const sendAll = vi.fn();
    async function* loop() {
      yield { type: AgentEvent.USAGE, usage: { prompt_tokens: 1000, completion_tokens: 10 } };
      yield { type: AgentEvent.DONE, reason: 'complete' };
    }
    await processAgentEvents(loop(), { session, sendAll, actionLog: [], quoteCredits: async () => { throw new Error('offline'); } });
    await vi.waitFor(() => expect(sendAll).toHaveBeenCalledWith('credits-progress', { creditsSpent: null, estimated: true }));
    expect(session.abortController.signal.aborted).toBe(false);
  });

  it('ignores a receipt a previous fallback rewrote', async () => {
    const session = buildSession();
    // An earlier turn fell back; the receipt still names the backup.
    session.currentRoutingReceipt.actualModel = 'deepseek-v4-pro';
    async function* loop() {
      yield { type: AgentEvent.USAGE, model: 'd4f', usage: { prompt_tokens: 1_000, completion_tokens: 10 } };
      yield { type: AgentEvent.DONE, reason: 'complete' };
    }
    await processAgentEvents(loop(), { session, sendAll: vi.fn(), actionLog: [] });
    expect(Object.keys(session._buildTokens.byModel)).toEqual(['d4f']);
  });
});
