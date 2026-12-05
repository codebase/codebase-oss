/**
 * Stripe delivers subscription lifecycle webhooks in no particular order.
 * These tests pin that a delayed OLDER event cannot undo a newer one, and
 * that a cancellation of a subscription the user has already replaced does
 * not downgrade them (launch T1.8).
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
      getByStripeCustomerId: 'internal.users.getByStripeCustomerId',
      claimSubscriptionEvent: 'internal.users.claimSubscriptionEvent',
      patchByExternalId: 'internal.users.patchByExternalId',
    },
  },
};
vi.mock('/convex/_generated/api.js', () => REFS);
vi.mock('../../convex/_generated/api.js', () => REFS);

vi.mock('../lib/env.js', async () => {
  const actual: any = await vi.importActual('../lib/env.js');
  return { ...actual, env: { ...actual.env, STRIPE_PRICE_STARTER_MONTHLY: 'price_starter_m' } };
});

import { handleWebhookEvent } from '../services/stripeService.js';

const mutationsNamed = (name: string) =>
  mocks.convexMutation.mock.calls.filter((c) => c[0] === name);

function stubUser(overrides = {}) {
  mocks.convexQuery.mockImplementation(async (ref: string) => {
    if (ref === 'internal.users.getByStripeCustomerId') {
      return { externalId: 'user-1', stripeSubscriptionId: 'sub_new', ...overrides };
    }
    if (ref === 'internal.credits.getBalance') {
      return { planId: 'pro', billingCycle: 'monthly' };
    }
    return null;
  });
}

function stubMutations({ stale = false } = {}) {
  mocks.convexMutation.mockImplementation(async (ref: string) => {
    if (ref === 'internal.stripeWebhookEvents.claim') return { claimed: true };
    if (ref === 'internal.users.claimSubscriptionEvent') return stale ? { stale: true, lastApplied: 2_000 } : { stale: false };
    return {};
  });
}

describe('Stripe subscription event ordering', () => {
  beforeEach(() => {
    mocks.convexQuery.mockReset();
    mocks.convexMutation.mockReset();
  });

  it('claims ordering per user with event.created before applying an update', async () => {
    stubUser();
    stubMutations();

    const result = await handleWebhookEvent({
      id: 'evt_new',
      type: 'customer.subscription.updated',
      created: 3_000,
      data: { object: { customer: 'cus_1', status: 'active', items: { data: [{ price: { id: 'price_starter_m' } }] } } },
    });

    expect(mutationsNamed('internal.users.claimSubscriptionEvent')[0]?.[1]).toEqual({
      externalId: 'user-1',
      eventCreated: 3_000,
    });
    expect(result.action).toMatch(/^subscription\.updated:starter/);
    expect(mutationsNamed('internal.credits.upgradePlan')).toHaveLength(1);
  });

  it('skips a delayed update that Stripe emitted before the last applied one', async () => {
    stubUser();
    stubMutations({ stale: true });

    const result = await handleWebhookEvent({
      id: 'evt_old',
      type: 'customer.subscription.updated',
      created: 1_000,
      data: { object: { customer: 'cus_1', status: 'active', items: { data: [{ price: { id: 'price_starter_m' } }] } } },
    });

    expect(result).toMatchObject({ handled: true, action: 'subscription.updated:stale' });
    expect(mutationsNamed('internal.credits.upgradePlan')).toHaveLength(0);
    expect(mutationsNamed('internal.credits.setBillingStatus')).toHaveLength(0);
    // Stale is final: the event is marked processed so Stripe stops retrying it.
    expect(mutationsNamed('internal.stripeWebhookEvents.markProcessed')).toHaveLength(1);
  });

  it('does not downgrade when the cancelled subscription is not the one the user is on', async () => {
    stubUser({ stripeSubscriptionId: 'sub_new' });
    stubMutations();

    const result = await handleWebhookEvent({
      id: 'evt_del',
      type: 'customer.subscription.deleted',
      created: 3_000,
      data: { object: { id: 'sub_old', customer: 'cus_1' } },
    });

    expect(result).toMatchObject({ handled: true, action: 'subscription.deleted:superseded' });
    expect(mutationsNamed('internal.credits.upgradePlan')).toHaveLength(0);
  });

  it('advances the watermark on checkout so a pre-checkout event cannot roll it back', async () => {
    stubUser();
    stubMutations();

    await handleWebhookEvent({
      id: 'evt_checkout',
      type: 'checkout.session.completed',
      created: 2_500,
      data: { object: {
        id: 'cs_1', mode: 'subscription', customer: 'cus_1', subscription: 'sub_new',
        payment_status: 'paid', client_reference_id: 'user-1',
        metadata: { planId: 'starter', billingCycle: 'monthly' },
      } },
    });

    expect(mutationsNamed('internal.credits.upgradePlan')[0]?.[1]).toMatchObject({
      userId: 'user-1', checkout: { eventCreated: 2_500 },
    });
    expect(mutationsNamed('internal.users.claimSubscriptionEvent')).toHaveLength(0);
  });

  it('still downgrades when the current subscription is cancelled', async () => {
    stubUser({ stripeSubscriptionId: 'sub_new' });
    stubMutations();

    const result = await handleWebhookEvent({
      id: 'evt_del2',
      type: 'customer.subscription.deleted',
      created: 3_000,
      data: { object: { id: 'sub_new', customer: 'cus_1' } },
    });

    expect(result.handled).toBe(true);
    expect(mutationsNamed('internal.credits.upgradePlan')[0]?.[1]).toMatchObject({ userId: 'user-1', planId: 'free' });
  });
});
