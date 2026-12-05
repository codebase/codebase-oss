import { router, publicProcedure, authedProcedure } from '../trpc.js';
import { usageInput } from '../schemas/credits.js';
import { getBalance, getUsageHistory, isCreditSystemAvailable } from '../../services/creditService.js';
import { convexQuery } from '../../lib/convexClient.js';

export const creditsRouter = router({
  balance: authedProcedure
    .query(async ({ ctx }) => {
      return await getBalance(ctx.userId);
    }),

  usage: authedProcedure
    .input(usageInput)
    .query(async ({ input, ctx }) => {
      const rows = await getUsageHistory(ctx.userId, {
        limit: input.limit,
        offset: input.offset,
      });
      return { usage: rows, limit: input.limit, offset: input.offset };
    }),

  plans: publicProcedure.query(async () => {
    try {
      const convexApiPath = ['..', '..', '..', 'convex', '_generated', 'api.js'].join('/');
      const mod: any = await import(convexApiPath).catch(() => null);
      if (!mod) throw new Error('Convex API not available');
      const plans = await convexQuery(mod.api.plans.list, {});
      if (plans && plans.length > 0) {
        return {
          plans: plans.map((p: any) => ({
            plan_id: p.planId,
            name: p.name,
            price_cents: p.priceCents,
            monthly_credits: p.monthlyCredits,
          })),
        };
      }
    } catch {
      // Convex unavailable
    }

    return { plans: [] };
  }),

  // NOTE: plan upgrades are intentionally NOT exposed here. Granting a paid
  // plan must only happen server-side after Stripe confirms payment
  // (stripeService → internal.credits.upgradePlan). A client-callable upgrade
  // is a billing-fraud vector — any authed user could self-grant any plan for
  // free. Use POST /billing/checkout to start a paid upgrade.

  status: publicProcedure.query(async () => {
    const available = await isCreditSystemAvailable();
    return { available };
  }),
});
