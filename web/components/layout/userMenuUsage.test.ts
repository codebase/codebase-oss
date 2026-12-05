import { describe, expect, it } from 'vitest';
import { creditUsageForDisplay, normalizeCreditBalanceForDisplay, preferredCreditBalanceSource } from './userMenuUsage';

describe('normalizeCreditBalanceForDisplay', () => {
  it('uses top-level monthlyCredits from v1 credit balances', () => {
    expect(
      normalizeCreditBalanceForDisplay({
        creditsRemaining: 750,
        monthlyCredits: 1000,
        plan: 'pro',
      }),
    ).toMatchObject({
      allowance: 1000,
      creditsRemaining: 750,
      plan: 'pro',
    });
  });

  it('accepts nested plan allowance from Convex or tRPC balances', () => {
    expect(
      normalizeCreditBalanceForDisplay({
        creditsRemaining: 10,
        plan: { name: 'team', monthlyCredits: 40 },
      }),
    ).toMatchObject({
      allowance: 40,
      creditsRemaining: 10,
      plan: 'team',
    });
  });

  it('normalizes second-based reset timestamps to milliseconds', () => {
    expect(normalizeCreditBalanceForDisplay({ periodEnd: 2_000_000_000 }).periodEnd).toBe(2_000_000_000_000);
  });
});

describe('creditUsageForDisplay', () => {
  it('shows an exhausted plan at zero rather than hiding its meter', () => {
    const balance = normalizeCreditBalanceForDisplay({ planName: 'Free', monthlyCredits: 1000, planCredits: 0, creditsRemaining: 0 });
    expect(creditUsageForDisplay(balance)).toMatchObject({ used: 1000, pct: 100, color: '#ef4444' });
    expect(balance.creditsRemaining).toBe(0);
  });

  it('does not count purchased top-ups as unused monthly allowance', () => {
    const balance = normalizeCreditBalanceForDisplay({ planName: 'Pro', monthlyCredits: 2000, planCredits: 500, creditsRemaining: 3500 });
    expect(creditUsageForDisplay(balance)).toMatchObject({ used: 1500, pct: 75 });
    expect(balance.creditsRemaining).toBe(3500);
  });

  it('retains rolling-release compatibility and shows the reset interval', () => {
    const balance = normalizeCreditBalanceForDisplay({ monthlyCredits: 1000, creditsRemaining: 250, periodEnd: 1_800_000_000_000 });
    expect(creditUsageForDisplay(balance, 1_800_000_000_000 - 86_400_000)).toMatchObject({ used: 750, pct: 75, days: 1 });
  });

  it('does not invent an allowance for a purchase-only or unavailable plan', () => {
    expect(creditUsageForDisplay(normalizeCreditBalanceForDisplay({ monthlyCredits: 0, creditsRemaining: 0 }))).toBeNull();
    expect(normalizeCreditBalanceForDisplay({ planCredits: -5, creditsRemaining: -5 })).toMatchObject({ planCredits: 0, creditsRemaining: 0 });
  });
});

describe('preferredCreditBalanceSource', () => {
  it('uses the authenticated account billing payload before fallback balances', () => {
    const accountBilling = { planName: 'Pro', creditsRemaining: 24_908 };
    const staleFallback = { planName: 'Free', creditsRemaining: 0, monthlyCredits: 50 };

    expect(preferredCreditBalanceSource(accountBilling, undefined, staleFallback)).toBe(accountBilling);
  });

  it('retains the existing balance fallback when account settings are unavailable', () => {
    const fallback = { planName: 'Builder', creditsRemaining: 1_200 };
    expect(preferredCreditBalanceSource(undefined, undefined, fallback)).toBe(fallback);
  });
});
