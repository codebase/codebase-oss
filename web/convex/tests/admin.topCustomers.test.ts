import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs, testAnon } from "./auth.helpers";

const DAY_MS = 24 * 60 * 60 * 1000;

async function seedOperator(
  t: ReturnType<typeof testAs>,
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

async function seedPayer(
  t: ReturnType<typeof testAs>,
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

describe("admin.lifecycle.topCustomers", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.lifecycle.topCustomers as any, {
        callerExternalId: "ext-user",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns paying customers ranked by MRR descending", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    await seedPayer(t, "u-small", "starter", 1900);
    await seedPayer(t, "u-big", "pro", 4900);
    await seedPayer(t, "u-mid", "builder", 2900);

    const r = await t.query(api.admin.lifecycle.topCustomers as any, {
      callerExternalId: "ext-admin",
      limit: 10,
    }) as any;
    expect(r.rows.length).toBe(3);
    expect(r.rows.map((row: any) => row.externalId)).toEqual([
      "u-big",
      "u-mid",
      "u-small",
    ]);
    expect(r.rows[0].mrrCents).toBe(4900);
  });

  it("returns empty when no paying customers exist", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    const r = await t.query(api.admin.lifecycle.topCustomers as any, {
      callerExternalId: "ext-admin",
    }) as any;
    expect(r.rows).toEqual([]);
  });
});
