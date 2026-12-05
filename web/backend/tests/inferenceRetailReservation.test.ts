import { describe, expect, it, vi } from 'vitest';
import { estimateInferenceCall, preflightInference, releaseInferenceHold, repriceInferenceHold } from '../services/inferenceBilling.js';

const estimate = () => estimateInferenceCall({
  model: { inputCostPerMTok: 0.025, outputCostPerMTok: 0.1 },
  request: { messages: [{ role: 'user', content: 'hi' }] }, maxTokens: 10_000,
});
const retail = { retailInputRate: 0.5, retailOutputRate: 2 };
const depsFor = (balance: number, rates: object | undefined = retail) => ({
  isCreditSystemAvailable: async () => true,
  checkBuildAllowed: vi.fn(async () => ({ allowed: true, creditsRemaining: balance, retailPricing: rates })),
});

describe('authoritative inference retail holds', () => {
  it('refuses a low balance that covers nominal GPU wholesale but not retail', async () => {
    expect(estimate().credits).toBe(2);
    const result = await preflightInference({ userId: 'retail-low', model: 'd4f', estimate: estimate() }, depsFor(10));
    expect(result.refusal).toMatchObject({ status: 402, body: { code: 'insufficient-credits' } });
  });

  it('reserves operator retail prices against concurrent calls and releases the hold', async () => {
    const args = { userId: 'retail-parallel', model: 'd4f', estimate: estimate() };
    const deps = depsFor(30);
    const results = await Promise.all([preflightInference(args, deps), preflightInference(args, deps)]);
    const accepted = results.filter((result) => result.reservation);
    expect(accepted).toHaveLength(1);
    expect(accepted[0].reservation.hold.credits).toBe(21);
    expect(results.find((result) => result.refusal).refusal.status).toBe(402);
    releaseInferenceHold(accepted[0].reservation);
    const next = await preflightInference(args, deps);
    expect(next.reservation).toBeDefined();
    releaseInferenceHold(next.reservation);
  });

  it.each([undefined, { retailInputRate: -1, retailOutputRate: 2 }, { retailInputRate: 0.5 }])(
    'fails closed on missing or invalid pricing', async (rates) => {
      const deps = depsFor(100);
      deps.checkBuildAllowed.mockResolvedValue({ allowed: true, creditsRemaining: 100, retailPricing: rates });
      const result = await preflightInference({ userId: 'retail-invalid', model: 'd4f', estimate: estimate() }, deps);
      expect(result.refusal.status).toBe(503);
    },
  );

  it('does not let a generous account balance override an API-key spending limit', async () => {
    const result = await preflightInference({ userId: 'retail-key', model: 'd4f', estimate: estimate(),
      apiKey: { prefix: 'cb_live_retailtest', budgetCredits: 15, creditsSpent: 0 } }, depsFor(1000));
    expect(result.refusal).toMatchObject({ status: 402, body: { code: 'key-budget-exhausted' } });
  });

  it('uses the fallback retail card and restores the old hold when it cannot fit', async () => {
    const initial = await preflightInference({ userId: 'retail-fallback', model: 'd4f', estimate: estimate() }, depsFor(100));
    const reservation = initial.reservation;
    try {
      await expect(repriceInferenceHold({ reservation, userId: 'retail-fallback', model: 'premium', estimate: estimate() },
        depsFor(100, { retailInputRate: 3, retailOutputRate: 15 }))).rejects.toMatchObject({ statusCode: 402 });
      expect(reservation.hold.credits).toBe(21);
      expect(reservation.estimate.credits).toBe(21);
    } finally { releaseInferenceHold(reservation); }
  });

  it('keeps fixed-price image estimates independent of token pricing', async () => {
    const result = await preflightInference({ userId: 'retail-image', model: 'grid-image',
      estimate: { inputTokens: 0, outputTokens: 0, credits: 20 } }, depsFor(100, {}));
    expect(result.reservation.hold.credits).toBe(20);
    releaseInferenceHold(result.reservation);
  });
});
