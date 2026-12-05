import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs, testAnon } from "./auth.helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedOperator(
  t: any,
  externalId: string,
  role: "founder" | "admin" | "staff" | null,
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("users", {
      externalId,
      email: `${externalId}@test`,
      name: externalId,
      role: role ?? undefined,
      createdAt: now,
      updatedAt: now,
    });
  });
}

async function seedPaidUser(
  t: any,
  externalId: string,
  planId: string,
  priceCents: number,
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    await ctx.db.insert("users", {
      externalId,
      email: `${externalId}@test`,
      name: externalId,
      createdAt: now - 60 * DAY_MS,
      updatedAt: now,
    });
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
    await ctx.db.insert("userCredits", {
      userId: externalId,
      planId,
      creditsRemaining: 1000,
      periodStart: now - 30 * DAY_MS,
      periodEnd: now,
      updatedAt: now,
      billingStatus: "active",
    });
  });
}

describe("admin.lifecycle.captureSnapshot", () => {
  it("inserts a row with current MRR/users counts", async () => {
    const t = testAnon();
    await seedOperator(t, "ext-admin", "admin");
    await seedPaidUser(t, "u-1", "starter", 1900);
    await seedPaidUser(t, "u-2", "pro", 4900);

    const r = await t.mutation(internal.admin.lifecycle.captureSnapshot as any, {});
    expect(r.updated).toBe(false);

    const rows = await t.run(async (ctx: any) => {
      return ctx.db.query("metricsSnapshots").collect();
    });
    expect(rows.length).toBe(1);
    expect(rows[0].mrrCents).toBe(6800);
    expect(rows[0].arrCents).toBe(81_600);
    expect(rows[0].usersPaid).toBe(2);
    expect(rows[0].usersTotal).toBe(3); // 2 paid + admin
  });

  it("is idempotent — re-running on the same day overwrites", async () => {
    const t = testAnon();
    await seedOperator(t, "ext-admin", "admin");
    await seedPaidUser(t, "u-1", "starter", 1900);

    await t.mutation(internal.admin.lifecycle.captureSnapshot as any, {});
    const r2 = await t.mutation(internal.admin.lifecycle.captureSnapshot as any, {});
    expect(r2.updated).toBe(true);

    const rows = await t.run(async (ctx: any) => {
      return ctx.db.query("metricsSnapshots").collect();
    });
    expect(rows.length).toBe(1);
  });
});

describe("admin.lifecycle.snapshotHistory", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.lifecycle.snapshotHistory as any, {
        callerExternalId: "ext-user",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns rows oldest-first", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    const now = Date.now();
    await t.run(async (ctx: any) => {
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert("metricsSnapshots", {
          date: new Date(now - i * DAY_MS).toISOString().slice(0, 10),
          capturedAt: now - i * DAY_MS,
          mrrCents: 1000 + i * 100,
          arrCents: (1000 + i * 100) * 12,
          usersTotal: 10 + i,
          usersPaid: 1 + i,
          usersActive30d: 5 + i,
          buildsLast24h: 20 + i,
          marginPctLast30d: 0.4,
          pastDuePaying: 0,
          pausedPaying: 0,
        });
      }
    });
    const r = await t.query(api.admin.lifecycle.snapshotHistory as any, {
      callerExternalId: "ext-admin",
      days: 30,
    }) as any;
    expect(r.rows.length).toBe(5);
    // oldest first
    for (let i = 1; i < r.rows.length; i++) {
      expect(r.rows[i].date >= r.rows[i - 1].date).toBe(true);
    }
  });
});
