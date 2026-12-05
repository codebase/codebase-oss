/**
 * admin.abuse — manual flag, sweep, list, detail, resolve.
 */
import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { seedFounder } from "./auth.helpers";

// Identity is carried by the harness now (seedFounder); this value is
// only the (ignored) legacy callerExternalId arg that validators still require.
const founder = "founder-ext";

async function seedPlanAndUser(t: any, externalId: string, planId: string, priceCents: number) {
  await t.mutation(api.users.getOrCreate, { externalId, email: `${externalId}@t.io` });
  await t.run(async (ctx: any) => {
    const existing = await ctx.db
      .query("plans")
      .withIndex("by_planId", (q: any) => q.eq("planId", planId))
      .unique();
    if (!existing) {
      await ctx.db.insert("plans", {
        planId,
        name: planId,
        priceCents,
        monthlyCredits: 1000,
      });
    }
  });
  await t.mutation(internal.credits.ensureUser, { userId: externalId });
  await t.run(async (ctx: any) => {
    const row = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q: any) => q.eq("userId", externalId))
      .unique();
    if (row) await ctx.db.patch(row._id, { planId });
  });
}

describe("admin.abuse", () => {
  it("manualFlag creates an open flag and lists it", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.abuse.manualFlag, {
      callerExternalId: founder,
      externalId: "u-1",
      severity: "warn",
      summary: "looked sus",
    });
    const flags = await t.query(api.admin.abuse.list, {
      callerExternalId: founder,
      status: "open",
    });
    expect(flags.length).toBe(1);
    expect(flags[0].source).toBe("manual");
    expect(flags[0].severity).toBe("warn");
  });

  it("resolve transitions status and stores note", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.abuse.manualFlag, {
      callerExternalId: founder,
      externalId: "u-1",
      severity: "info",
      summary: "edge case",
    });
    const flags = await t.query(api.admin.abuse.list, {
      callerExternalId: founder,
    });
    const id = flags[0]._id;
    await t.mutation(api.admin.abuse.resolve, {
      callerExternalId: founder,
      flagId: id,
      status: "dismissed",
      note: "false positive",
    });
    const after = await t.query(api.admin.abuse.detail, {
      callerExternalId: founder,
      flagId: id,
    });
    expect(after?.flag.status).toBe("dismissed");
    expect(after?.flag.reviewNote).toBe("false positive");
  });

  it("runSweep raises a margin-bleed flag when COGS exceeds plan price", async () => {
    const t = await seedFounder();
    // Starter = 1200 cents = $12 = 12,000,000 microdollars.
    await seedPlanAndUser(t, "bleeder", "starter", 1200);
    // Insert usage rows totaling > 12,000,000 microdollars in the last day.
    await t.run(async (ctx: any) => {
      const now = Date.now();
      // 30M microdollars = $30 spent against a $12 plan — > 2× triggers
      // the "critical" severity rung.
      await ctx.db.insert("usageLog", {
        userId: "bleeder",
        sessionId: "s1",
        model: "claude-opus-4-6",
        provider: "anthropic",
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        costMicrodollars: 30_000_000,
        creditsCharged: 30_000,
        buildType: "any",
        isCheapModel: false,
        timestamp: now - 60_000,
      });
    });
    const res = await t.mutation(api.admin.abuse.runSweep, {
      callerExternalId: founder,
    });
    expect(res.inserted).toBe(1);
    const flags = await t.query(api.admin.abuse.list, {
      callerExternalId: founder,
      source: "margin-bleed",
    });
    expect(flags.length).toBe(1);
    expect(flags[0].severity).toBe("critical"); // 30M > 2× 12M
  });

  it("runSweep is idempotent within an open-flag window", async () => {
    const t = await seedFounder();
    await seedPlanAndUser(t, "bleeder", "starter", 1200);
    await t.run(async (ctx: any) => {
      await ctx.db.insert("usageLog", {
        userId: "bleeder",
        sessionId: "s1",
        model: "claude-opus-4-6",
        provider: "anthropic",
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        costMicrodollars: 14_000_000,
        creditsCharged: 14_000,
        buildType: "any",
        isCheapModel: false,
        timestamp: Date.now() - 60_000,
      });
    });
    const r1 = await t.mutation(api.admin.abuse.runSweep, { callerExternalId: founder });
    const r2 = await t.mutation(api.admin.abuse.runSweep, { callerExternalId: founder });
    expect(r1.inserted).toBe(1);
    expect(r2.inserted).toBe(0);
  });
});
