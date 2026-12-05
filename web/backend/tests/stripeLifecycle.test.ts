import { describe, expect, it } from 'vitest';

import {
  canProvisionSubscription,
  isSubscriptionInvoice,
  isPaidCheckoutSession,
  shouldResetQuotaForInvoice,
} from '../services/stripeService.js';

describe('Stripe entitlement lifecycle guards', () => {
  it('provisions only active or trialing subscriptions', () => {
    expect(canProvisionSubscription('active')).toBe(true);
    expect(canProvisionSubscription('trialing')).toBe(true);

    for (const status of ['incomplete', 'incomplete_expired', 'past_due', 'unpaid', 'paused', 'canceled']) {
      expect(canProvisionSubscription(status)).toBe(false);
    }
  });

  it('does not grant a plan for an unpaid Checkout session', () => {
    expect(isPaidCheckoutSession('paid')).toBe(true);
    expect(isPaidCheckoutSession('no_payment_required')).toBe(true);
    expect(isPaidCheckoutSession('unpaid')).toBe(false);
    expect(isPaidCheckoutSession(undefined)).toBe(false);
  });

  it('refills quotas only for scheduled subscription renewals', () => {
    expect(shouldResetQuotaForInvoice({ billing_reason: 'subscription_cycle' })).toBe(true);
    expect(shouldResetQuotaForInvoice({ billing_reason: 'subscription_create' })).toBe(false);
    expect(shouldResetQuotaForInvoice({ billing_reason: 'subscription_update' })).toBe(false);
    expect(shouldResetQuotaForInvoice({ billing_reason: 'manual' })).toBe(false);
  });

  it('does not treat manual invoices as subscription recovery', () => {
    expect(isSubscriptionInvoice({ billing_reason: 'subscription_cycle' })).toBe(true);
    expect(isSubscriptionInvoice({ billing_reason: 'subscription_create' })).toBe(true);
    expect(isSubscriptionInvoice({ billing_reason: 'subscription_update' })).toBe(true);
    expect(isSubscriptionInvoice({ billing_reason: 'manual' })).toBe(false);
    expect(isSubscriptionInvoice({})).toBe(false);
  });
});
