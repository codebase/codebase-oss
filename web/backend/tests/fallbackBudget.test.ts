import { describe, expect, it } from 'vitest';

import { buildBudgetBreach, noteFallbackTokenBaseline } from '../agent/buildEventProcessor.js';

describe('fallback provider budget', () => {
  it('stops a build that spends past the fallback cap with a clear message', () => {
    const breach = buildBudgetBreach({ totalCost: 1.2, fallbackCost: 0.8 });
    expect(breach).toMatchObject({ code: 'budget-exceeded', limit: 0.75, fallback: true });
    expect(breach!.message).toContain('backup provider reached its $0.75 spend limit');
    expect(breach!.message).toContain('The files written so far are kept');
  });

  it('keeps the normal cap for builds on the primary provider', () => {
    expect(buildBudgetBreach({ totalCost: 3.0, fallbackCost: null })).toBeNull();
    expect(buildBudgetBreach({ totalCost: 3.6, fallbackCost: null })).toMatchObject({ limit: 3.5, fallback: false });
    expect(buildBudgetBreach({ totalCost: 2.0, fallbackCost: 0.5 })).toBeNull();
  });

  it('honours overrides', () => {
    expect(buildBudgetBreach({ totalCost: 0.4, fallbackCost: 0.4 }, { maxFallbackCost: 0.25 })).toMatchObject({ limit: 0.25 });
  });

  it('counts fallback spend from the switch, once per build', () => {
    const session: any = {
      _buildTokens: { input: 1000, output: 200, cachedInput: 0 },
      currentRoutingReceipt: {},
    };
    noteFallbackTokenBaseline(session);
    expect(session.currentRoutingReceipt.fallbackTokenBaseline).toBeUndefined();

    session.currentRoutingReceipt.providerFallback = { fromModel: 'a', toModel: 'b' };
    noteFallbackTokenBaseline(session);
    expect(session.currentRoutingReceipt.fallbackTokenBaseline).toEqual({ input: 1000, output: 200, cachedInput: 0 });

    session._buildTokens.input = 5000;
    noteFallbackTokenBaseline(session);
    expect(session.currentRoutingReceipt.fallbackTokenBaseline.input).toBe(1000);
  });
});
