import { describe, expect, it } from 'vitest';
import { internal } from '../_generated/api';
import { testAs } from './auth.helpers';

async function setup() {
  const t = testAs('buyer');
  await t.mutation(internal.plans.seed, {});
  await t.mutation(internal.credits.ensureUser, { userId: 'buyer' });
  await t.run(async (ctx) => {
    await ctx.db.insert('users', { externalId: 'buyer', stripeCustomerId: 'cus_old', stripeSubscriptionId: 'sub_old',
      createdAt: 1, updatedAt: 1 });
  });
  return t;
}
const purchase = { userId: 'buyer', planId: 'starter', billingCycle: 'monthly' as const,
  checkout: { sessionId: 'cs_new', subscriptionId: 'sub_new', customerId: 'cus_new', eventCreated: 5000 } };

describe('atomic Stripe checkout fulfillment', () => {
  it('leaves linkage and receipts untouched on failure, then grants on retry', async () => {
    const t = await setup();
    await expect(t.mutation(internal.credits.upgradePlan, { ...purchase, planId: 'not-a-plan' })).rejects.toThrow('Unknown plan');
    expect(await t.run((ctx) => ctx.db.query('stripeSubscriptionGrants').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('users').first())).toMatchObject({ stripeSubscriptionId: 'sub_old' });
    const result = await t.mutation(internal.credits.upgradePlan, purchase);
    expect(result).toMatchObject({ planId: 'starter', checkoutProvisioned: true, billingStatus: 'active' });
    expect(await t.run((ctx) => ctx.db.query('users').first())).toMatchObject({
      stripeSubscriptionId: 'sub_new', stripeCustomerId: 'cus_new', subscriptionEventAt: 5000,
    });
    expect(await t.run((ctx) => ctx.db.query('stripeSubscriptionGrants').collect())).toHaveLength(1);
  });

  it('does not refill credits spent after an acknowledged or response-lost grant', async () => {
    const t = await setup();
    await t.mutation(internal.credits.upgradePlan, purchase);
    await t.run(async (ctx) => {
      const credit = await ctx.db.query('userCredits').first();
      await ctx.db.patch(credit!._id, { creditsRemaining: 7 });
    });
    expect(await t.mutation(internal.credits.upgradePlan, purchase)).toMatchObject({ checkoutProvisioned: false });
    expect(await t.mutation(internal.credits.upgradePlan, { ...purchase,
      checkout: { ...purchase.checkout, sessionId: 'cs_other_same_subscription' } })).toMatchObject({ checkoutProvisioned: false });
    expect((await t.query(internal.credits.getBalance, { userId: 'buyer' })).creditsRemaining).toBe(7);
    expect(await t.run((ctx) => ctx.db.query('stripeSubscriptionGrants').collect())).toHaveLength(1);
  });

  it('does not let an old checkout supersede a newer subscription event', async () => {
    const t = await setup();
    await t.run(async (ctx) => {
      const user = await ctx.db.query('users').first();
      await ctx.db.patch(user!._id, { subscriptionEventAt: 6000 });
    });
    expect(await t.mutation(internal.credits.upgradePlan, purchase)).toMatchObject({ checkoutStale: true, checkoutProvisioned: false });
    expect(await t.run((ctx) => ctx.db.query('users').first())).toMatchObject({ stripeSubscriptionId: 'sub_old' });
    expect(await t.run((ctx) => ctx.db.query('stripeSubscriptionGrants').collect())).toEqual([]);
  });

  it('fails closed for an unknown account without recording fulfillment', async () => {
    const t = await setup();
    await expect(t.mutation(internal.credits.upgradePlan, { ...purchase, userId: 'missing' })).rejects.toThrow('Checkout user not found');
    expect(await t.run((ctx) => ctx.db.query('stripeSubscriptionGrants').collect())).toEqual([]);
  });
});
