/**
 * checkout.session.completed must provision a NEW subscription even when
 * the plan id matches the row (a lapsed subscriber buying the same plan
 * again), while a replay of the same checkout stays idempotent (T1.8).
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
      setBillingStatus: 'internal.credits.setBillingStatus',
    },
    users: {
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
      claimSubscriptionEvent: 'internal.users.claimSubscriptionEvent',
      patchByExternalId: 'internal.users.patchByExternalId',
    },
  },
};
vi.mock('/convex/_generated/api.js', () => REFS);
vi.mock('../../convex/_generated/api.js', () => REFS);

import { handleWebhookEvent } from '../services/stripeService.js';

const upgradeCalls = () =>
  mocks.convexMutation.mock.calls.filter((c) => c[0] === 'internal.credits.upgradePlan');

function checkoutEvent(subscription: string) {
  return {
    id: `evt_${subscription}`,
    type: 'checkout.session.completed',
    created: 5_000,
    data: { object: {
      id: `cs_${subscription}`, mode: 'subscription', customer: 'cus_1', subscription,
      payment_status: 'paid', client_reference_id: 'user-1',
      metadata: { planId: 'starter', billingCycle: 'monthly' },
    } },
  };
}

function stub({ currentSubscription }: { currentSubscription?: string }) {
  mocks.convexQuery.mockImplementation(async (ref: string) => {
    if (ref === 'internal.users.getByExternalIdInternal') {
      return { externalId: 'user-1', stripeSubscriptionId: currentSubscription };
    }
    // Row already says starter/monthly — the "unchanged" case.
    if (ref === 'internal.credits.getBalance') return { planId: 'starter', billingCycle: 'monthly' };
    return null;
  });
  mocks.convexMutation.mockImplementation(async (ref: string) => {
    if (ref === 'internal.stripeWebhookEvents.claim') return { claimed: true };
    if (ref === 'internal.credits.upgradePlan') return { checkoutProvisioned: currentSubscription !== 'sub_fresh' };
    return {};
  });
}

describe('checkout provisioning', () => {
  beforeEach(() => {
    mocks.convexQuery.mockReset();
    mocks.convexMutation.mockReset();
  });

  it('provisions a new subscription for the same plan the row already shows', async () => {
    stub({ currentSubscription: 'sub_lapsed' });

    const result = await handleWebhookEvent(checkoutEvent('sub_fresh'));

    expect(upgradeCalls()).toHaveLength(1);
    expect(upgradeCalls()[0]?.[1]).toEqual({ userId: 'user-1', planId: 'starter', billingCycle: 'monthly',
      checkout: { sessionId: 'cs_sub_fresh', subscriptionId: 'sub_fresh', customerId: 'cus_1', eventCreated: 5000 } });
    expect(mocks.convexMutation.mock.calls.some(([ref]) => ref === 'internal.users.patchByExternalId')).toBe(false);
    expect(result.action).toBe('checkout:starter:monthly:provisioned');
  });

  it('does not re-provision a replay of the same checkout', async () => {
    stub({ currentSubscription: 'sub_fresh' });

    const result = await handleWebhookEvent(checkoutEvent('sub_fresh'));

    expect(upgradeCalls()).toHaveLength(1);
    expect(result.action).toBe('checkout:starter:monthly:unchanged');
  });

  it('retries the full atomic fulfillment after a transient failure', async () => {
    stub({ currentSubscription: 'sub_lapsed' });
    const base = mocks.convexMutation.getMockImplementation()!;
    let first = true;
    mocks.convexMutation.mockImplementation(async (ref, args) => {
      if (ref === 'internal.credits.upgradePlan' && first) { first = false; throw new Error('transient failure'); }
      return base(ref, args);
    });
    const event = checkoutEvent('sub_fresh');
    await expect(handleWebhookEvent(event)).rejects.toThrow('transient failure');
    expect(mocks.convexMutation.mock.calls.some(([ref]) => ref === 'internal.stripeWebhookEvents.markProcessed')).toBe(false);
    expect((await handleWebhookEvent(event)).action).toBe('checkout:starter:monthly:provisioned');
    expect(upgradeCalls()).toHaveLength(2);
    expect(upgradeCalls()[0][1]).toEqual(upgradeCalls()[1][1]);
  });
});
