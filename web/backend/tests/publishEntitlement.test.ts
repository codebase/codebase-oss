/**
 * Publishing is a paid feature, but "paid" includes an account that bought
 * credits on the free plan (an x402 wallet or a Stripe top-up), not only a
 * subscription. Dunning still blocks everyone.
 */
import { describe, expect, it, vi } from 'vitest';

const mockGetBalance = vi.hoisted(() => vi.fn());
vi.mock('../services/creditService.js', () => ({ getBalance: (...args: any[]) => mockGetBalance(...args) }));
vi.mock('../services/publishChecklist.js', () => ({ runChecklist: vi.fn() }));
vi.mock('../services/buildSandbox.js', () => ({
  buildProject: vi.fn(), createIsolatedPublishWorkspace: vi.fn(), removeIsolatedPublishWorkspace: vi.fn(), sanitizePublicBuildEnv: (v: unknown) => v,
}));
vi.mock('../services/projectSecretsService.js', () => ({ resolveSecretsForSandbox: vi.fn() }));
vi.mock('../lib/logger.js', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));

import { PURCHASE_ENTITLEMENT_WINDOW_MS, isPublishEntitled, publishEntitlementRefusal } from '../services/publishGate.js';

const DAY = 24 * 60 * 60 * 1000;
const now = 1_800_000_000_000;

describe('isPublishEntitled', () => {
  it('entitles any paid plan and refuses a free plan that never paid', () => {
    expect(isPublishEntitled({ planId: 'builder', billingStatus: 'active' }, now)).toBe(true);
    expect(isPublishEntitled({ planId: 'pro' }, now)).toBe(true);
    expect(isPublishEntitled({ planId: 'free', billingStatus: 'active', purchasedCredits: 0, lastPurchaseAt: null }, now)).toBe(false);
    expect(isPublishEntitled({ planId: 'free' }, now)).toBe(false);
    expect(isPublishEntitled(null, now)).toBe(false);
  });

  it('entitles a free plan with unspent purchased credits (x402 or Stripe top-up)', () => {
    expect(isPublishEntitled({ planId: 'free', purchasedCredits: 1 }, now)).toBe(true);
    expect(isPublishEntitled({ planId: 'free', purchasedCredits: 500, billingStatus: 'active' }, now)).toBe(true);
  });

  it('entitles a free plan whose credits were bought within 30 days even once they are spent', () => {
    expect(isPublishEntitled({ planId: 'free', purchasedCredits: 0, lastPurchaseAt: now - 29 * DAY }, now)).toBe(true);
    expect(isPublishEntitled({ planId: 'free', purchasedCredits: 0, lastPurchaseAt: now - PURCHASE_ENTITLEMENT_WINDOW_MS }, now)).toBe(true);
    expect(isPublishEntitled({ planId: 'free', purchasedCredits: 0, lastPurchaseAt: now - 31 * DAY }, now)).toBe(false);
  });

  it('refuses an account in dunning whatever it is on or bought', () => {
    expect(isPublishEntitled({ planId: 'pro', billingStatus: 'past_due' }, now)).toBe(false);
    expect(isPublishEntitled({ planId: 'free', billingStatus: 'paused', purchasedCredits: 900, lastPurchaseAt: now }, now)).toBe(false);
  });
});

describe('publishEntitlementRefusal', () => {
  it('turns the rule into a 402 with the upgrade hint, and null when entitled', async () => {
    mockGetBalance.mockResolvedValueOnce({ planId: 'free', purchasedCredits: 0, lastPurchaseAt: null });
    expect(await publishEntitlementRefusal('u1')).toEqual({
      status: 402,
      body: { error: 'Publishing requires an active paid plan or purchased credits.', upgradeRequired: true },
    });
    mockGetBalance.mockResolvedValueOnce({ planId: 'free', purchasedCredits: 500, lastPurchaseAt: Date.now() });
    expect(await publishEntitlementRefusal('x402:0xabc')).toBeNull();
    expect(mockGetBalance).toHaveBeenCalledWith('x402:0xabc');
  });
});
