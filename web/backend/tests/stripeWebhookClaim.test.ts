/**
 * Service-level guard for the Stripe webhook claim wiring (code-ydhr).
 *
 * `convex/stripeWebhookEvents.ts` has its own suite proving `claim` is atomic.
 * That proves the mutation behaves — NOT that production reaches it. This file
 * pins the other half: that `handleWebhookEvent` actually claims before it
 * dispatches, and releases the claim on every path that must stay retryable.
 *
 * Regression context: a merge briefly restored the older read-then-act shape
 * (byEventId -> handler -> record). Stripe delivers at-least-once, so two
 * concurrent retries of one event.id both passed that check and both ran the
 * side effect; credits.resetPeriod is an absolute overwrite, so the duplicate
 * granted a second free month. The convex tests stayed green throughout,
 * because nothing called `claim`.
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

// stripeService resolves convex through a computed dynamic import:
//   import(['..','..','convex','_generated','api.js'].join('/'))
// vitest cannot statically intercept a computed specifier, so it resolves the
// id against its own virtual root — mock that id.
const REFS = {
  api: { credits: {}, users: {} },
  internal: {
    stripeWebhookEvents: {
      claim: 'internal.stripeWebhookEvents.claim',
      release: 'internal.stripeWebhookEvents.release',
      markProcessed: 'internal.stripeWebhookEvents.markProcessed',
    },
    credits: { resetPeriod: 'internal.credits.resetPeriod' },
    users: { getByExternalIdInternal: 'internal.users.getByExternalIdInternal' },
  },
};
vi.mock('/convex/_generated/api.js', () => REFS);
vi.mock('../../convex/_generated/api.js', () => REFS);

import { handleWebhookEvent } from '../services/stripeService.js';

const claimCalls = () =>
  mocks.convexMutation.mock.calls.filter((c) => c[0] === 'internal.stripeWebhookEvents.claim');
const releaseCalls = () =>
  mocks.convexMutation.mock.calls.filter((c) => c[0] === 'internal.stripeWebhookEvents.release');

describe('Stripe webhook claim wiring (code-ydhr)', () => {
  beforeEach(() => {
    mocks.convexQuery.mockReset();
    mocks.convexMutation.mockReset();
  });

  it('claims the event before dispatching, keyed by event.id', async () => {
    mocks.convexMutation.mockResolvedValue({ claimed: true });

    await handleWebhookEvent({ id: 'evt_1', type: 'not.a.real.type', data: { object: {} } });

    expect(claimCalls()).toHaveLength(1);
    expect(claimCalls()[0]?.[1]).toMatchObject({ eventId: 'evt_1', eventType: 'not.a.real.type' });
  });

  it('refuses a duplicate delivery and runs no side effect', async () => {
    // Second concurrent retry loses the claim.
    mocks.convexMutation.mockResolvedValue({ claimed: false });

    const result = await handleWebhookEvent({
      id: 'evt_dup',
      type: 'invoice.payment_succeeded',
      data: { object: {} },
    });

    expect(result).toMatchObject({ handled: false, action: 'duplicate' });
    // The ONLY convex write may be the claim attempt itself — crucially no
    // credits.resetPeriod, which is an absolute overwrite.
    const nonClaim = mocks.convexMutation.mock.calls.filter(
      (c) => c[0] !== 'internal.stripeWebhookEvents.claim',
    );
    expect(nonClaim).toEqual([]);
  });

  it('releases the claim for an unrecognised event type so a later handler can replay it', async () => {
    mocks.convexMutation.mockResolvedValue({ claimed: true });

    const result = await handleWebhookEvent({
      id: 'evt_unknown',
      type: 'some.future.event',
      data: { object: {} },
    });

    expect(result).toMatchObject({ handled: false });
    expect(String(result.action)).toContain('ignored');
    expect(releaseCalls()).toHaveLength(1);
    expect(releaseCalls()[0]?.[1]).toMatchObject({ eventId: 'evt_unknown' });
  });

  // A renewal invoice for a customer we cannot resolve. onPaymentSucceeded
  // returns handled:false, which must stay retryable rather than being sealed
  // as processed — otherwise the real grant is lost once the user row appears.
  const renewalInvoice = {
    customer: 'cus_unknown',
    billing_reason: 'subscription_cycle',
  };

  it('releases the claim when a handler declines, so the event stays retryable', async () => {
    mocks.convexMutation.mockResolvedValue({ claimed: true });
    mocks.convexQuery.mockResolvedValue(null); // unknown customer

    const result = await handleWebhookEvent({
      id: 'evt_decline',
      type: 'invoice.payment_succeeded',
      data: { object: renewalInvoice },
    });

    expect(result).toMatchObject({ handled: false });
    expect(releaseCalls()).toHaveLength(1);
    expect(releaseCalls()[0]?.[1]).toMatchObject({ eventId: 'evt_decline' });
    // and it must NOT be sealed as processed
    const marked = mocks.convexMutation.mock.calls.filter(
      (c) => c[0] === 'internal.stripeWebhookEvents.markProcessed',
    );
    expect(marked).toEqual([]);
  });

  it('releases the claim when a handler throws, so Stripe retries', async () => {
    mocks.convexMutation.mockImplementation(async (ref: string) => {
      if (ref === 'internal.stripeWebhookEvents.claim') return { claimed: true };
      if (ref === 'internal.stripeWebhookEvents.release') return null;
      throw new Error('convex down mid-dispatch');
    });
    mocks.convexQuery.mockRejectedValue(new Error('convex down mid-dispatch'));

    await expect(
      handleWebhookEvent({
        id: 'evt_boom',
        type: 'invoice.payment_succeeded',
        data: { object: renewalInvoice },
      }),
    ).rejects.toThrow();

    expect(releaseCalls()).toHaveLength(1);
    expect(releaseCalls()[0]?.[1]).toMatchObject({ eventId: 'evt_boom' });
  });
});
