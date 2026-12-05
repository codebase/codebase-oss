/**
 * A chargeback on a credit top-up must take back the disputed credits, not
 * only pause the account; a dispute on a plan payment still just pauses.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  sessionsList: vi.fn(),
  chargesRetrieve: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: mocks.convexQuery,
  convexMutation: mocks.convexMutation,
  convexAction: vi.fn(),
}));

vi.mock('stripe', () => ({
  default: class {
    checkout = { sessions: { list: mocks.sessionsList } };
    charges = { retrieve: mocks.chargesRetrieve };
  },
}));

vi.mock('../lib/env.js', async () => {
  const actual: any = await vi.importActual('../lib/env.js');
  return { ...actual, requireEnv: () => 'sk_test_dummy' };
});

const REFS = {
  api: { credits: {}, users: {} },
  internal: {
    stripeWebhookEvents: {
      claim: 'internal.stripeWebhookEvents.claim',
      release: 'internal.stripeWebhookEvents.release',
      markProcessed: 'internal.stripeWebhookEvents.markProcessed',
    },
    credits: {
      setBillingStatus: 'internal.credits.setBillingStatus',
      revokeTopupBySession: 'internal.credits.revokeTopupBySession',
    },
    users: { getByStripeCustomerId: 'internal.users.getByStripeCustomerId' },
  },
};
vi.mock('/convex/_generated/api.js', () => REFS);
vi.mock('../../convex/_generated/api.js', () => REFS);

import { handleWebhookEvent } from '../services/stripeService.js';

const calls = (name: string) => mocks.convexMutation.mock.calls.filter((c) => c[0] === name);

function dispute(id: string) {
  return {
    id: `evt_${id}`, type: 'charge.dispute.created', created: 1,
    data: { object: { id: `dp_${id}`, payment_intent: 'pi_1', charge: 'ch_1' } },
  };
}

describe('charge.dispute.created', () => {
  beforeEach(() => {
    for (const m of Object.values(mocks)) m.mockReset();
    mocks.convexMutation.mockImplementation(async (ref: string) => {
      if (ref === 'internal.stripeWebhookEvents.claim') return { claimed: true };
      if (ref === 'internal.credits.revokeTopupBySession') return { revoked: true, reversed: 5000 };
      return {};
    });
  });

  it('pauses the account and revokes the disputed top-up credits', async () => {
    mocks.sessionsList.mockResolvedValue({ data: [{
      id: 'cs_topup', mode: 'payment', client_reference_id: 'user-1', metadata: { type: 'topup' },
    }] });

    const result = await handleWebhookEvent(dispute('a'));

    expect(calls('internal.credits.setBillingStatus')[0]?.[1]).toEqual({ userId: 'user-1', billingStatus: 'paused' });
    expect(calls('internal.credits.revokeTopupBySession')[0]?.[1]).toEqual({ sessionId: 'cs_topup' });
    expect(result.action).toBe('dispute:paused:user-1:topup-revoked');
  });

  it('only pauses when the disputed payment was a plan subscription', async () => {
    mocks.sessionsList.mockResolvedValue({ data: [{
      id: 'cs_plan', mode: 'subscription', client_reference_id: 'user-1', metadata: { planId: 'pro' },
    }] });

    const result = await handleWebhookEvent(dispute('b'));

    expect(calls('internal.credits.setBillingStatus')).toHaveLength(1);
    expect(calls('internal.credits.revokeTopupBySession')).toHaveLength(0);
    expect(result.action).toBe('dispute:paused:user-1');
  });
});
