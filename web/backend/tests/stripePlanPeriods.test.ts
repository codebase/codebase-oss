/**
 * Plan changes are mid-period (no refill, Stripe's period kept); only a new
 * subscription, the cancel-to-Free downgrade, and the renewal invoice start a
 * fresh grant — and those carry Stripe's current period.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: mocks.convexQuery,
  convexMutation: mocks.convexMutation,
  convexAction: vi.fn(),
}));

const REFS = {
  api: { credits: {}, users: {} },
  internal: {
    stripeWebhookEvents: {
      claim: 'internal.stripeWebhookEvents.claim',
      release: 'internal.stripeWebhookEvents.release',
      markProcessed: 'internal.stripeWebhookEvents.markProcessed',
    },
    credits: {
      getBalance: 'internal.credits.getBalance',
      upgradePlan: 'internal.credits.upgradePlan',
      resetPeriod: 'internal.credits.resetPeriod',
      setBillingStatus: 'internal.credits.setBillingStatus',
    },
    users: {
      getByStripeCustomerId: 'internal.users.getByStripeCustomerId',
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
      claimSubscriptionEvent: 'internal.users.claimSubscriptionEvent',
      patchByExternalId: 'internal.users.patchByExternalId',
    },
  },
};
vi.mock('/convex/_generated/api.js', () => REFS);
vi.mock('../../convex/_generated/api.js', () => REFS);

vi.mock('../lib/env.js', async () => {
  const actual: any = await vi.importActual('../lib/env.js');
  return {
    ...actual,
    env: { ...actual.env, STRIPE_PRICE_PRO_MONTHLY: 'price_pro_m', STRIPE_PRICE_BUILDER_MONTHLY: 'price_builder_m' },
  };
});

import { handleWebhookEvent, stripePeriodMs } from '../services/stripeService.js';

const calls = (name: string) => mocks.convexMutation.mock.calls.filter((c) => c[0] === name);

function stub() {
  mocks.convexQuery.mockImplementation(async (ref: string) => {
    if (ref === 'internal.users.getByStripeCustomerId' || ref === 'internal.users.getByExternalIdInternal') {
      return { externalId: 'user-1', stripeSubscriptionId: 'sub_1' };
    }
    if (ref === 'internal.credits.getBalance') return { planId: 'builder', billingCycle: 'monthly' };
    return null;
  });
  mocks.convexMutation.mockImplementation(async (ref: string) => {
    if (ref === 'internal.stripeWebhookEvents.claim') return { claimed: true };
    if (ref === 'internal.users.claimSubscriptionEvent') return { stale: false };
    return {};
  });
}

describe('Stripe plan periods', () => {
  beforeEach(() => {
    mocks.convexQuery.mockReset();
    mocks.convexMutation.mockReset();
    stub();
  });

  it('reads the current period from a subscription (top-level or item-level) and an invoice line', () => {
    expect(stripePeriodMs({ current_period_start: 100, current_period_end: 200 }))
      .toEqual({ periodStart: 100_000, periodEnd: 200_000 });
    expect(stripePeriodMs({ items: { data: [{ current_period_start: 1, current_period_end: 2 }] } }))
      .toEqual({ periodStart: 1000, periodEnd: 2000 });
    expect(stripePeriodMs({ lines: { data: [{ period: { start: 5, end: 9 } }] } }))
      .toEqual({ periodStart: 5000, periodEnd: 9000 });
    expect(stripePeriodMs({})).toEqual({});
  });

  it('applies a subscription.updated plan switch as a mid-period change with Stripe\'s period', async () => {
    await handleWebhookEvent({
      id: 'evt_up', type: 'customer.subscription.updated', created: 3_000,
      data: { object: {
        id: 'sub_1', customer: 'cus_1', status: 'active', current_period_start: 1_000, current_period_end: 2_000,
        items: { data: [{ price: { id: 'price_pro_m' } }] },
      } },
    });
    const args = calls('internal.credits.upgradePlan')[0]?.[1];
    expect(args).toMatchObject({ userId: 'user-1', planId: 'pro', periodStart: 1_000_000, periodEnd: 2_000_000 });
    expect(args.refill).toBeUndefined();
  });

  it('refills on a new subscription checkout', async () => {
    await handleWebhookEvent({
      id: 'evt_co', type: 'checkout.session.completed', created: 3_000,
      data: { object: {
        id: 'cs_1', mode: 'subscription', customer: 'cus_1', subscription: 'sub_2',
        payment_status: 'paid', client_reference_id: 'user-1', metadata: { planId: 'pro', billingCycle: 'monthly' },
      } },
    });
    expect(calls('internal.credits.upgradePlan')[0]?.[1]).toMatchObject({ planId: 'pro',
      checkout: { subscriptionId: 'sub_2', sessionId: 'cs_1' } });
  });

  it('refills to Free when the current subscription is cancelled', async () => {
    await handleWebhookEvent({
      id: 'evt_del', type: 'customer.subscription.deleted', created: 3_000,
      data: { object: { id: 'sub_1', customer: 'cus_1' } },
    });
    expect(calls('internal.credits.upgradePlan')[0]?.[1]).toMatchObject({ planId: 'free', refill: true });
  });

  it('passes the renewal invoice period to resetPeriod', async () => {
    await handleWebhookEvent({
      id: 'evt_inv', type: 'invoice.payment_succeeded', created: 3_000,
      data: { object: {
        id: 'in_1', customer: 'cus_1', billing_reason: 'subscription_cycle',
        lines: { data: [{ period: { start: 4_000, end: 5_000 } }] },
      } },
    });
    expect(calls('internal.credits.resetPeriod')[0]?.[1]).toEqual({
      userId: 'user-1', periodStart: 4_000_000, periodEnd: 5_000_000,
    });
  });
});
