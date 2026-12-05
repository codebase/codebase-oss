import { beforeEach, describe, expect, it, vi } from 'vitest';

const mutation = vi.hoisted(() => vi.fn());
vi.mock('../lib/convexClient.js', () => ({ convexMutation: mutation, convexQuery: vi.fn() }));
vi.mock('../../convex/_generated/api.js', () => ({ api: {}, internal: { credits: {
  ensureUser: 'ensureUser', settleBuildUsage: 'settleBuildUsage',
} } }));
import { settleBuildUsage } from '../services/creditService.js';

const input = { debitKey: 'build:s:1234', chargeCredits: true, apiKeyPrefix: 'test-prefix',
  segments: [{ model: 'test-model', inputTokens: 1, cachedInputTokens: 0, outputTokens: 2, inputTokensIncludeCached: true }],
  usageLog: { sessionId: 's', model: 'test-model', provider: 'test', inputTokens: 1, outputTokens: 2,
    buildType: 'initial', isCheap: true, scaffoldId: undefined, qaUserId: null, review: null,
    governor: null, routing: { selectedModel: 'test-model' } } };

beforeEach(() => mutation.mockReset().mockResolvedValue({ creditsCharged: 3 }));

describe('build settlement service boundary', () => {
  it('sends one atomic settlement with sanitized optional history metadata', async () => {
    expect(await settleBuildUsage('u', input)).toEqual({ creditsCharged: 3 });
    expect(mutation.mock.calls.map(([ref]) => ref)).toEqual(['ensureUser', 'settleBuildUsage']);
    const args = mutation.mock.calls[1][1];
    expect(args).toMatchObject({ userId: 'u', debitKey: input.debitKey, segments: input.segments,
      apiKeyPrefix: 'test-prefix', usageLog: { sessionId: 's', isCheapModel: true, routing: input.usageLog.routing } });
    for (const key of ['isCheap', 'scaffoldId', 'qaUserId', 'review', 'governor']) expect(args.usageLog).not.toHaveProperty(key);
  });

  it('propagates an unconfirmed mutation instead of inventing a zero charge', async () => {
    mutation.mockImplementation(async (ref) => {
      if (ref === 'settleBuildUsage') throw new Error('response lost');
      return {};
    });
    await expect(settleBuildUsage('u', input)).rejects.toThrow('response lost');
  });
});
