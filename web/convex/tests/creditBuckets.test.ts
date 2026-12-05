import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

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

async function usageRow(t: any, userId: string, outcome: string, creditsCharged: number) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("usageLog", {
      userId, sessionId: `s-${outcome}`, model: "m", provider: "p",
      inputTokens: 1, outputTokens: 1, costMicrodollars: 1, creditsCharged,
      buildType: "initial", isCheapModel: true, buildOutcome: outcome, timestamp: Date.now(),
    }),
  );
}

describe("grants and refunds survive the period reset", () => {
  it("admin grants land in the non-expiring pool", async () => {
    const t = await seedFounder("founder-ext");
    const id = await seedAccount(t, "u-grant", 100, 0);
    await t.mutation(api.admin.users.grantCredits, {
      callerExternalId: "founder-ext", externalId: "u-grant", amount: 500, reason: "comp",
    });
    const row = await t.run(async (ctx: any) => ctx.db.get(id));
    expect(row.purchasedCredits).toBe(500);
    expect(row.creditsRemaining).toBe(100);
  });

  it("admin deductions drain the plan pool first, then purchased, never below zero", async () => {
    const t = await seedFounder("founder-ext");
    const id = await seedAccount(t, "u-deduct", 100, 300);
    const res = await t.mutation(api.admin.users.grantCredits, {
      callerExternalId: "founder-ext", externalId: "u-deduct", amount: -250, reason: "clawback",
    });
    const row = await t.run(async (ctx: any) => ctx.db.get(id));
    expect(row.creditsRemaining).toBe(0);
    expect(row.purchasedCredits).toBe(150);
    expect(res.creditsRemaining).toBe(150);
  });

  it("failed-build refunds land in the non-expiring pool", async () => {
    const t = testAs("u-refund");
    const id = await seedAccount(t, "u-refund", 40, 0);
    await usageRow(t, "u-refund", "qa_failed", 7);
    await t.mutation(internal.credits.refundFailedBuildCredits, {});
    const row = await t.run(async (ctx: any) => ctx.db.get(id));
    expect(row.purchasedCredits).toBe(7);
    expect(row.creditsRemaining).toBe(40);
  });

  it("no-change build corrections land in the non-expiring pool", async () => {
    const t = testAs("u-nochange");
    const id = await seedAccount(t, "u-nochange", 40, 1);
    const usageLogId = await usageRow(t, "u-nochange", "success", 9);
    await t.mutation(internal.credits.correctNoChangeBuildCharge, {
      usageLogId, expectedUserId: "u-nochange", expectedSessionId: "s-success",
    });
    const row = await t.run(async (ctx: any) => ctx.db.get(id));
    expect(row.purchasedCredits).toBe(10);
    expect(row.creditsRemaining).toBe(40);
  });
});
