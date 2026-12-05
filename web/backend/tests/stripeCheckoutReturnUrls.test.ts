import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  convexAction: vi.fn(),
}));
// stripeService resolves convex through a computed dynamic import; mock the
// ids vitest resolves it to (see stripeWebhookClaim.test.ts).
vi.mock('/convex/_generated/api.js', () => ({ api: {}, internal: {} }));
vi.mock('../../convex/_generated/api.js', () => ({ api: {}, internal: {} }));

import { subscriptionCheckoutReturnUrls } from '../services/stripeService.js';

describe('subscriptionCheckoutReturnUrls', () => {
  it('returns a paid subscriber to the /checkout/success flow', () => {
    const { success_url } = subscriptionCheckoutReturnUrls('https://codebase.design', 'builder', 'monthly');
    expect(success_url).toBe('https://codebase.design/checkout/success?session_id={CHECKOUT_SESSION_ID}');
  });

  it('returns a cancelled buyer to the plan they were buying with a notice flag', () => {
    const { cancel_url } = subscriptionCheckoutReturnUrls('https://codebase.design', 'pro', 'annual');
    expect(cancel_url).toBe('https://codebase.design/checkout?plan=pro&cycle=annual&billing=cancelled');
  });

  it('never returns to the settings page, which ignores ?billing=', () => {
    const urls = subscriptionCheckoutReturnUrls('https://codebase.design', 'starter', 'monthly');
    expect(urls.success_url).not.toContain('/settings');
    expect(urls.cancel_url).not.toContain('/settings');
  });
});
