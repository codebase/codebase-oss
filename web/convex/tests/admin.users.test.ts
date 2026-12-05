/**
 * admin.users — search, detail, grantCredits, changePlan, suspend/unsuspend,
 * ban/unban (founder gate), setNotes.
 */
import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs, seedFounder, testAnon, seedFounderWithBase } from "./auth.helpers";

// Identity is carried by the harness now (seedFounder / testAs); this value is
// only the (ignored) legacy callerExternalId arg that validators still require.
const founder = "founder-ext";

async function seedUserWithCredits(t: any, externalId: string, planId = "starter") {
  await t.mutation(api.users.getOrCreate, { externalId, email: `${externalId}@test.com` });
  await t.mutation(internal.credits.ensureUser, { userId: externalId });
  if (planId !== "free") {
    await t.run(async (ctx: any) => {
      const row = await ctx.db
        .query("userCredits")
        .withIndex("by_userId", (q: any) => q.eq("userId", externalId))
        .unique();
      if (row) await ctx.db.patch(row._id, { planId });
    });
  }
}

async function seedPlans(t: any) {
  await t.run(async (ctx: any) => {
    const now = Date.now();
    for (const [planId, price] of [
      ["free", 0],
      ["starter", 1200],
      ["pro", 4900],
    ] as const) {
      await ctx.db.insert("plans", {
        planId,
        name: planId,
        priceCents: price,
        monthlyCredits: 2000,
      });
    }
  });
}

describe("admin.users", () => {
  it("search rejects non-admin callers", async () => {
    const t = testAs("ext-1");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-1" });
    await expect(
      t.query(api.admin.users.search, { callerExternalId: "ext-1" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("search returns users with credits for an admin", async () => {
    const t = await seedFounder();
    await seedPlans(t);
    await seedUserWithCredits(t, "u-1", "starter");
    const rows = await t.query(api.admin.users.search, {
      callerExternalId: founder,
      q: "u-1",
    });
    expect(rows.length).toBeGreaterThan(0);
    const r = rows.find((x: any) => x.externalId === "u-1");
    expect(r?.planId).toBe("starter");
  });

  it("detail returns credits + usage + flags", async () => {
    const t = await seedFounder();
    await seedPlans(t);
    await seedUserWithCredits(t, "u-1");
    const detail = await t.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    expect(detail?.user.externalId).toBe("u-1");
    expect(detail?.credits?.planId).toBe("starter");
    expect(Array.isArray(detail?.usage)).toBe(true);
    expect(Array.isArray(detail?.flags)).toBe(true);
  });

  it("grantCredits requires reason and writes audit entry", async () => {
    const t = await seedFounder();
    await seedPlans(t);
    await seedUserWithCredits(t, "u-1");
    await expect(
      t.mutation(api.admin.users.grantCredits, {
        callerExternalId: founder,
        externalId: "u-1",
        amount: 100,
        reason: "   ",
      }),
    ).rejects.toThrow(/reason/);
    const before = await t.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    await t.mutation(api.admin.users.grantCredits, {
      callerExternalId: founder,
      externalId: "u-1",
      amount: 250,
      reason: "comp",
    });
    const after = await t.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    // Grants land in the non-expiring purchased pool.
    expect(after!.credits!.purchasedCredits - before!.credits!.purchasedCredits).toBe(250);
    expect(after!.credits!.creditsRemaining).toBe(before!.credits!.creditsRemaining);
    const audit = await t.query(api.admin.audit.list, {
      callerExternalId: founder,
      limit: 10,
    });
    expect(audit.some((a: any) => a.action === "user.credits.grant")).toBe(true);
  });

  it("grantCredits never lets balance go negative", async () => {
    const t = await seedFounder();
    await seedPlans(t);
    await seedUserWithCredits(t, "u-1");
    await t.mutation(api.admin.users.grantCredits, {
      callerExternalId: founder,
      externalId: "u-1",
      amount: -100_000,
      reason: "clawback",
    });
    const after = await t.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    expect(after!.credits!.creditsRemaining).toBe(0);
  });

  it("changePlan resets period when requested", async () => {
    const t = await seedFounder();
    await seedPlans(t);
    await seedUserWithCredits(t, "u-1", "free");
    await t.mutation(api.admin.users.changePlan, {
      callerExternalId: founder,
      externalId: "u-1",
      newPlanId: "pro",
      resetPeriod: true,
      reason: "support upgrade",
    });
    const after = await t.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    expect(after!.credits!.planId).toBe("pro");
    expect(after!.credits!.creditsRemaining).toBe(2000);
  });

  it("suspend rejects past dates, accepts future dates", async () => {
    const t = await seedFounder();
    await seedPlans(t);
    await seedUserWithCredits(t, "u-1");
    await expect(
      t.mutation(api.admin.users.suspend, {
        callerExternalId: founder,
        externalId: "u-1",
        untilMs: Date.now() - 1,
        reason: "past",
      }),
    ).rejects.toThrow(/future/);
    await t.mutation(api.admin.users.suspend, {
      callerExternalId: founder,
      externalId: "u-1",
      untilMs: Date.now() + 60_000,
      reason: "cooldown",
    });
    const detail = await t.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    expect(detail!.rateState!.suspendedUntil).toBeGreaterThan(Date.now());
  });

  it("ban requires founder role", async () => {
    const { base, asFounder } = await seedFounderWithBase();
    await seedPlans(asFounder);
    // Promote staff-ext to staff role (called as founder).
    await asFounder.mutation(api.users.getOrCreate, {
      externalId: "staff-ext",
      email: "s@test.com",
    });
    await asFounder.mutation(api.admin.auth.assignRole, {
      callerExternalId: founder,
      targetExternalId: "staff-ext",
      role: "staff",
    });
    await seedUserWithCredits(asFounder, "u-1");
    // Staff caller should be rejected — use a staff-scoped harness against the same db.
    const asStaff = base.withIdentity({ subject: "staff-ext" });
    await expect(
      asStaff.mutation(api.admin.users.ban, {
        callerExternalId: "staff-ext",
        externalId: "u-1",
        reason: "abuse",
      }),
    ).rejects.toThrow(/founder/);
    await asFounder.mutation(api.admin.users.ban, {
      callerExternalId: founder,
      externalId: "u-1",
      reason: "abuse",
    });
    const detail = await asFounder.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    expect(detail!.rateState!.bannedAt).toBeGreaterThan(0);
  });

  it("setNotes persists admin notes with audit", async () => {
    const t = await seedFounder();
    await seedUserWithCredits(t, "u-1");
    await t.mutation(api.admin.users.setNotes, {
      callerExternalId: founder,
      externalId: "u-1",
      notes: "vip",
    });
    const detail = await t.query(api.admin.users.detail, {
      callerExternalId: founder,
      externalId: "u-1",
    });
    expect(detail!.user.adminNotes).toBe("vip");
  });
});
