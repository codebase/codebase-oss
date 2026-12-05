/**
 * Anthropic bills prompt-cache writes at 1.25x input and reports them only
 * as cache_creation_input_tokens, outside input_tokens. They must survive the
 * adapter, the ledger and the debit. debitCredits has no cache-write field,
 * so the write premium is folded into the input tokens it prices.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import { streamChatAnthropic } from '../agent/anthropicProvider.js';
// @ts-expect-error — plain JS module
import { buildTokenSegments, estimateBuildTokenCost, normalizeUsage, recordBuildUsage } from '../agent/build/buildTokenLedger.js';
// @ts-expect-error — plain JS module
import { debitBuildCredits } from '../agent/build/creditDebiting.js';
import { AgentEvent, accumulateUsage } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';

afterEach(() => vi.unstubAllGlobals());

const sse = (events: object[]) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

function atomicServices(debitCredits: (userId: string, segment: object) => Promise<{ costMicrodollars: number; creditsCharged: number }>, logUsage = vi.fn()) {
  return {
    logUsage, getBalance: vi.fn().mockResolvedValue({ creditsRemaining: 10 }),
    settleBuildUsage: vi.fn(async (userId, args) => {
      const segment = args.segments[0];
      const debit = await debitCredits(userId, segment);
      return { ...debit, costMicrodollars: segment.providerCostMicrodollars ?? debit.costMicrodollars,
        segments: [{ ...debit, model: segment.model }] };
    }),
  };
}

describe('Anthropic cache-write tokens', () => {
  it('accumulates OpenRouter costs and cache writes without mutating prior usage', () => {
    const first = { prompt_tokens: 100, cost: 0.02, prompt_tokens_details: { cached_tokens: 40, cache_write_tokens: 60 } };
    const sum = accumulateUsage(first, { prompt_tokens: 100, cost: 0.01, prompt_tokens_details: { cached_tokens: 90, cache_write_tokens: 10 } });
    expect(sum).toMatchObject({ cost: 0.03, prompt_tokens_details: { cached_tokens: 130, cache_write_tokens: 70 } });
    expect(first.prompt_tokens_details).toEqual({ cached_tokens: 40, cache_write_tokens: 60 });
    expect(accumulateUsage({ cost: 0 }, { cost: 0 }).cost).toBe(0);
    expect(accumulateUsage({ cost: 0.02 }, { prompt_tokens: 10 }).costIsPartial).toBe(true);
    expect(accumulateUsage({ prompt_tokens: 10 }, { cost: 0.02 }).costIsPartial).toBe(true);
    expect(accumulateUsage({ cost: -1 }, { cost: 0.02 }).costIsPartial).toBe(true);
  });

  it('records reported costs but falls back to an estimate for incomplete cost coverage', () => {
    const resolve = () => ({ provider: 'openrouter', protocol: 'openai', model: {
      inputCostPerMTok: 2, cachedInputCostPerMTok: 2, outputCostPerMTok: 4,
      providerCostMultiplier: 1.055,
    } });
    const session: any = { _buildTokens: { input: 0, output: 0, cachedInput: 0 } };
    recordBuildUsage(session, normalizeUsage({ prompt_tokens: 100, completion_tokens: 10, cost: 0,
      prompt_tokens_details: { cached_tokens: 90, cache_write_tokens: 10 } }), 'm');
    expect(session._buildTokens.byModel.m).toMatchObject({ cacheWriteInput: 10, providerCostUsd: 0 });
    expect(estimateBuildTokenCost(session._buildTokens, 'm', resolve)).toBeCloseTo(0.00024);
    recordBuildUsage(session, normalizeUsage({ prompt_tokens: 100, completion_tokens: 10 }), 'm');
    expect(session._buildTokens.byModel.m.providerCostIncomplete).toBe(true);
    expect(estimateBuildTokenCost(session._buildTokens, 'm', resolve)).toBeCloseTo(0.00048);
    const complete: any = { _buildTokens: { input: 0, output: 0, cachedInput: 0 } };
    recordBuildUsage(complete, normalizeUsage({ prompt_tokens: 100, cost: 0.02 }), 'm');
    expect(estimateBuildTokenCost(complete._buildTokens, 'm', resolve)).toBeCloseTo(0.0211);
    const costOnly = { input: 0, output: 0, cachedInput: 0, byModel: {
      m: { input: 0, output: 0, cachedInput: 0, providerCostUsd: 0.02 },
    } };
    expect(estimateBuildTokenCost(costOnly, 'm', resolve)).toBeCloseTo(0.0211);
  });

  it.each([0, 0.02])('settles complete provider expense %s without overriding retail credits', async (cost) => {
    // A fail-open credit service may return no cost; provider expense still exists.
    const debitCredits = vi.fn().mockResolvedValue({ costMicrodollars: 0, creditsCharged: 9 });
    const logUsage = vi.fn();
    const services = atomicServices(debitCredits, logUsage);
    await debitBuildCredits({ userId: 'u', sessionId: 's', _buildTokens: {
      input: 100, output: 10, cachedInput: 90, cacheWriteInput: 10,
      byModel: { m: { input: 100, output: 10, cachedInput: 90, cacheWriteInput: 10, providerCostUsd: cost } },
    } }, 'm', false, vi.fn(), true, { outcome: 'success', consumeTurn: true }, {
      services,
      resolveModelFn: () => ({ provider: 'openrouter', protocol: 'openai', model: { providerCostMultiplier: 1.055 } }),
    });
    expect(debitCredits).toHaveBeenCalledWith('u', expect.objectContaining({
      providerCostMicrodollars: Math.round(cost * 1.055 * 1e6),
      inputTokens: 100, cachedInputTokens: 90,
    }));
    expect(services.settleBuildUsage).toHaveBeenCalledWith('u', expect.objectContaining({
      usageLog: expect.objectContaining({ cacheWriteInputTokens: 10 }),
    }));
    expect(logUsage).not.toHaveBeenCalled();
  });

  it('does not pass incomplete or non-OpenRouter expense into settlement', async () => {
    for (const [provider, providerCostIncomplete] of [['openrouter', true], ['test', false]]) {
      const debitCredits = vi.fn().mockResolvedValue({ costMicrodollars: 1, creditsCharged: 1 });
      await debitBuildCredits({ userId: 'u', sessionId: 's', _buildTokens: {
        input: 100, output: 1, cachedInput: 90,
        byModel: { m: { input: 100, output: 1, cachedInput: 90, providerCostUsd: 0.02, providerCostIncomplete } },
      } }, 'm', false, vi.fn(), true, { outcome: 'success', consumeTurn: true }, {
        services: atomicServices(debitCredits),
        resolveModelFn: () => ({ provider, protocol: 'openai', model: {} }),
      });
      expect(debitCredits.mock.calls[0][1]).not.toHaveProperty('providerCostMicrodollars');
    }
  });

  it('carries message_start cache fields into the usage chunk', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(sse([
      { type: 'message_start', message: { usage: { input_tokens: 30, cache_creation_input_tokens: 5_000, cache_read_input_tokens: 2_000 } } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'hi' } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 7 } },
      { type: 'message_stop' },
    ]), { status: 200 })));
    const usage: any[] = [];
    for await (const chunk of streamChatAnthropic({
      providerId: 'anthropic', baseUrl: 'https://api.anthropic.test', apiKey: 'k', defaultParams: {},
      streamOptions: { timeoutMs: 1_000, idleTimeoutMs: 1_000, headers: {} },
    }, { model: 'claude-test', messages: [{ role: 'user', content: 'hi' }] })) {
      if (chunk.usage) usage.push(chunk.usage);
    }
    expect(usage).toEqual([expect.objectContaining({
      prompt_tokens: 30,
      completion_tokens: 7,
      cache_creation_input_tokens: 5_000,
      cache_read_input_tokens: 2_000,
    })]);
  });

  it('sums cache writes across the usage chunks of one turn', async () => {
    const provider = {
      streamChat: vi.fn(() => (async function* () {
        yield { choices: [], usage: { prompt_tokens: 10, completion_tokens: 1, cache_creation_input_tokens: 100 } };
        yield { choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }] };
        yield { choices: [], usage: { prompt_tokens: 20, completion_tokens: 2, cache_creation_input_tokens: 300 } };
      })()),
    };
    const conversation: any = {
      getMessages: () => [{ role: 'user', content: 'x' }],
      addMessage: vi.fn(),
      estimateTotalTokens: () => 10,
      needsCompaction: () => false,
      recordUsage: vi.fn(),
      getStats: () => ({}),
    };
    const events: any[] = [];
    for await (const e of agentLoop({ provider, model: 'm', conversation, tools: [], toolHandlers: {}, session: { sessionId: 's' } })) events.push(e);
    expect(provider.streamChat).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's' }));
    expect(events.find((e) => e.type === AgentEvent.USAGE).usage.cache_creation_input_tokens).toBe(400);
  });

  it('keeps cache writes through normalizeUsage and the ledger', () => {
    const usage = normalizeUsage({ prompt_tokens: 30, completion_tokens: 7, cache_read_input_tokens: 2_000, cache_creation_input_tokens: 5_000 });
    expect(usage).toEqual({ input: 30, output: 7, cachedInput: 2_000, cacheWriteInput: 5_000 });

    const session: any = { _buildTokens: { input: 0, output: 0, cachedInput: 0 } };
    recordBuildUsage(session, usage, 'claude-model');
    expect(session._buildTokens.cacheWriteInput).toBe(5_000);
    expect(buildTokenSegments(session._buildTokens, 'x')).toEqual([
      { model: 'claude-model', input: 30, output: 7, cachedInput: 2_000, cacheWriteInput: 5_000 },
    ]);
  });

  it('prices cache writes at 1.25x input in the live estimate', () => {
    const resolve = () => ({ protocol: 'anthropic', model: { inputCostPerMTok: 4, cachedInputCostPerMTok: 0.4, outputCostPerMTok: 20 } });
    const cost = estimateBuildTokenCost({
      input: 0, output: 0, cachedInput: 0,
      byModel: { 'claude-model': { input: 0, output: 0, cachedInput: 0, cacheWriteInput: 1_000_000 } },
    }, 'claude-model', resolve);
    expect(cost).toBeCloseTo(5, 6);
  });

  it('folds the write premium into the debited input tokens', async () => {
    const debitCredits = vi.fn().mockResolvedValue({ costMicrodollars: 1, creditsCharged: 1 });
    await debitBuildCredits(
      {
        userId: 'user-1',
        sessionId: 'session-1',
        _buildTokens: {
          input: 100, output: 10, cachedInput: 50, cacheWriteInput: 1_000,
          byModel: { 'claude-model': { input: 100, output: 10, cachedInput: 50, cacheWriteInput: 1_000 } },
        },
      },
      'claude-model',
      false,
      vi.fn(),
      true,
      { outcome: 'success', consumeTurn: true },
      {
        services: atomicServices(debitCredits),
        resolveModelFn: () => ({ provider: 'anthropic', protocol: 'anthropic', model: {} }),
        log: { info: vi.fn(), warn: vi.fn() },
      },
    );
    expect(debitCredits).toHaveBeenCalledWith('user-1', expect.objectContaining({
      inputTokens: 100 + 1_250,
      cachedInputTokens: 50,
      inputTokensIncludeCached: false,
    }));
  });
});
