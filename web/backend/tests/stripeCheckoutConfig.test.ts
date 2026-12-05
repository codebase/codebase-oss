import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  convexQuery: vi.fn(),
}));

vi.mock('stripe', () => ({
  default: class Stripe {
    checkout = { sessions: { create: mocks.createSession } };
  },
}));

vi.mock('../lib/env.js', () => ({
  env: {
    NEXT_PUBLIC_APP_URL: 'https://codebase.design',
    STRIPE_PRICE_TOPUP_SMALL: 'price_topup_small',
    STRIPE_PRICE_TOPUP_STARTER_V2: 'price_topup_starter_v2',
  },
  requireEnv: (key: string) => key === 'STRIPE_SECRET_KEY' ? 'sk_test_example' : undefined,
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: mocks.convexQuery,
  convexMutation: vi.fn(),
}));

import { CREDIT_PACKS, createTopupCheckout, listCreditPacks } from '../services/stripeService.js';

beforeEach(() => {
  mocks.createSession.mockReset();
  mocks.convexQuery.mockReset();
  mocks.createSession.mockResolvedValue({
    id: 'cs_test_topup',
    url: 'https://checkout.stripe.com/test',
  });
  mocks.convexQuery.mockResolvedValue(null);
});

describe('Stripe Checkout configuration', () => {
  it('keeps top-ups card-only until delayed-payment webhooks are handled', async () => {
    await createTopupCheckout('user_1', 'buyer@example.com', 'starter_v2');

    expect(mocks.createSession).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [{ price: 'price_topup_starter_v2', quantity: 1 }],
      metadata: { type: 'topup', userId: 'user_1', packId: 'starter_v2' },
    }));
  });
  it('retains legacy grants but never offers legacy purchases', async () => {
    expect(CREDIT_PACKS.small.credits).toBe(5000);
    expect(CREDIT_PACKS.medium.credits).toBe(12000);
    expect(CREDIT_PACKS.large.credits).toBe(30000);
    expect(listCreditPacks()).toEqual([{ id: 'starter_v2', credits: 1000, priceUsd: 5, label: '1,000 credits' }]);
    await expect(createTopupCheckout('user_1', undefined, 'small')).rejects.toThrow('Unknown or unconfigured');
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
  it('keeps the approved versioned grants immutable', () => {
    expect(['starter_v2', 'standard_v2', 'value_v2', 'plus_v2', 'max_v2'].map((id) => [CREDIT_PACKS[id].priceUsd, CREDIT_PACKS[id].credits])).toEqual([[5, 1000], [10, 2500], [25, 7500], [50, 17500], [100, 40000]]);
  });
});
