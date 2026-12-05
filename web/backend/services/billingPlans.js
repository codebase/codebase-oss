/**
 * Which subscriptions can be bought, shared by the browser billing route and
 * the API-key billing route so both accept and refuse exactly the same plans
 * and cycles, with the same fixed messages.
 */
import { flag } from '../lib/env.js';

export const PAID_PLANS = new Set(['starter', 'builder', 'pro', 'teams']);
export const BILLING_CYCLES = new Set(['monthly', 'annual']);

/**
 * Validate a checkout request. Returns `{ error }` (a user-facing sentence)
 * or `{ planId, billingCycle }` with the cycle defaulted to monthly.
 */
export function validateCheckoutRequest({ planId, billingCycle } = {}) {
  if (!planId) return { error: 'planId is required' };
  if (planId === 'free') return { error: 'Free plan does not require checkout' };
  if (!PAID_PLANS.has(planId)) return { error: 'Unknown plan' };
  // Teams advertises seats, a shared workspace and a shared credit pool, none
  // of which exist yet. Selling it would be selling a product we don't have.
  if (planId === 'teams' && !flag('TEAMS_PLAN_ENABLED', false)) {
    return { error: "Team plans aren't available yet. Contact us and we'll set one up with you." };
  }
  if (billingCycle != null && !BILLING_CYCLES.has(billingCycle)) {
    return { error: 'Unknown billing cycle' };
  }
  return { planId, billingCycle: billingCycle || 'monthly' };
}
