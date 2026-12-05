import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder } from "./auth.helpers";

async function seedAccount(t: any, userId: string, creditsRemaining: number, purchasedCredits: number) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("userCredits", {
      userId,
      planId: "starter",
      creditsRemaining,
      purchasedCredits,
      periodStart: Date.now(),
      periodEnd: Date.now() + 30 * 24 * 60 * 60 * 1000,
      updatedAt: Date.now(),
    }),
  );
}

describe("admin top-up reversal", () => {
  it("takes the reversed top-up out of the purchased pool, not the plan grant", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedAccount(t, "ext-admin", 5_000, 10_000);
    const topupId = await t.run(async (ctx: any) =>
      ctx.db.insert("creditTopups", {
        userId: "ext-admin", sessionId: "cs_1", packId: "medium", credits: 10_000, grantedAt: Date.now(),
      }),
    );

    const res = (await t.mutation(api.admin.billing.reverseTopup as any, {
      callerExternalId: "ext-admin", topupId, reason: "chargeback",
    })) as any;

    const row = await t.run(async (ctx: any) => ctx.db.get(id));
    expect(row.purchasedCredits).toBe(0);
    expect(row.creditsRemaining).toBe(5_000);
    expect(res.newBalance).toBe(5_000);
  });

  it("refuses when plan and purchased together cannot cover the reversal", async () => {
    const t = await seedFounder("ext-admin");
    await seedAccount(t, "ext-admin", 1_000, 2_000);
    const topupId = await t.run(async (ctx: any) =>
      ctx.db.insert("creditTopups", {
        userId: "ext-admin", sessionId: "cs_2", packId: "medium", credits: 10_000, grantedAt: Date.now(),
      }),
    );
    await expect(
      t.mutation(api.admin.billing.reverseTopup as any, { callerExternalId: "ext-admin", topupId, reason: "x" }),
    ).rejects.toThrow(/already been spent/);
  });
});
