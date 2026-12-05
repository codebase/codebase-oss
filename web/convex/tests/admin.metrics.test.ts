import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs, seedFounder } from "./auth.helpers";

async function seedOperator(
  t: any,
  externalId: string,
  role: "founder" | "admin" | "staff" | null,
) {
  return t.run(async (ctx: any) => {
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

describe("admin.metrics.overview", () => {
  it("rejects non-admin readers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);

    await expect(
      t.query(api.admin.metrics.overview as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns zeroed counters on empty database", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");

    const m = await t.query(api.admin.metrics.overview as any, {
      callerExternalId: "ext-admin",
    }) as any;
    expect(m.usersTotal).toBe(1); // just the admin
    expect(m.usersPaid).toBe(0);
    expect(m.last30d.buildsCount).toBe(0);
    expect(m.last30d.marginPct).toBe(0);
    expect(m.modelsTotal).toBe(0);
    expect(m.modelsMissingRetail).toBe(0);
    expect(m.planCounts).toMatchObject({ free: 0, starter: 0, builder: 0, pro: 0 });
  });

  it("counts models missing retail after seeding wholesale", async () => {
    const t = testAs("ext-admin");
    await t.mutation(internal.modelPricing.seed as any, {});
    await seedOperator(t, "ext-admin", "admin");

    const m = await t.query(api.admin.metrics.overview as any, {
      callerExternalId: "ext-admin",
    }) as any;
    // After seed, no retail exists yet → all models missing retail.
    expect(m.modelsTotal).toBeGreaterThanOrEqual(14);
    expect(m.modelsWithRetail).toBe(0);
    expect(m.modelsMissingRetail).toBe(m.modelsTotal);
  });

  it("shifts missingRetail count down as retail is added", async () => {
    const t = testAs("ext-admin");
    await t.mutation(internal.modelPricing.seed as any, {});
    // pricing.updateRetail is founder-only; metrics.overview just needs admin+.
    await seedOperator(t, "ext-admin", "founder");

    await t.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: "ext-admin",
      modelId: "claude-opus-4-6",
      retailInputPerMtok: 10,
      retailOutputPerMtok: 50,
      tier: "premium",
      reason: "test",
    });

    const m = await t.query(api.admin.metrics.overview as any, {
      callerExternalId: "ext-admin",
    }) as any;
    expect(m.modelsWithRetail).toBe(1);
    expect(m.modelsMissingRetail).toBe(m.modelsTotal - 1);
  });
});

describe("admin.metrics.dailyMargin", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.metrics.dailyMargin as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns exactly 30 day buckets ordered oldest-first", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");

    const rows = await t.query(api.admin.metrics.dailyMargin as any, {
      callerExternalId: "ext-admin",
    }) as any[];
    expect(rows.length).toBe(30);
    // Sorted ascending by dayStart.
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].dayStart).toBeGreaterThan(rows[i - 1].dayStart);
    }
    // Empty window: every bucket has zero builds and zero revenue.
    expect(rows.every((r: any) => r.builds === 0)).toBe(true);
    expect(rows.every((r: any) => r.marginPct === 0)).toBe(true);
  });

  it("aggregates usageLog rows into the matching day bucket", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");

    const now = Date.now();
    await t.run(async (ctx: any) => {
      await ctx.db.insert("usageLog", {
        userId: "u-1",
        sessionId: "s-1",
        model: "test-model",
        provider: "test",
        inputTokens: 100,
        outputTokens: 200,
        costMicrodollars: 1_000_000, // $1 wholesale
        creditsCharged: 2000, // 2000 × $0.001 = $2 retail
        buildType: "build",
        isCheapModel: true,
        timestamp: now,
      });
    });

    const rows = await t.query(api.admin.metrics.dailyMargin as any, {
      callerExternalId: "ext-admin",
    }) as any[];
    const today = rows[rows.length - 1];
    expect(today.builds).toBe(1);
    expect(today.wholesaleMicrodollars).toBe(1_000_000);
    expect(today.retailMicrodollars).toBe(2_000_000);
    expect(today.marginMicrodollars).toBe(1_000_000);
    expect(today.marginPct).toBeCloseTo(0.5, 3);
  });
});

describe("admin.metrics.alerts", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.metrics.alerts as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns empty counts when no flags or breakers exist", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    const a = await t.query(api.admin.metrics.alerts as any, {
      callerExternalId: "ext-admin",
    }) as any;
    expect(a).toMatchObject({
      openAbuseFlags: 0,
      topAbuseFlags: [],
      openBreakers: [],
    });
  });

  it("lists top-3 open abuse flags ordered critical > warn > info", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");

    await t.run(async (ctx: any) => {
      const now = Date.now();
      await ctx.db.insert("abuseFlags", {
        userId: "u-1", source: "manual", severity: "info",
        summary: "minor", status: "open", createdAt: now - 300,
      });
      await ctx.db.insert("abuseFlags", {
        userId: "u-2", source: "manual", severity: "critical",
        summary: "bad", status: "open", createdAt: now - 200,
      });
      await ctx.db.insert("abuseFlags", {
        userId: "u-3", source: "manual", severity: "warn",
        summary: "iffy", status: "open", createdAt: now - 100,
      });
      // Resolved flags stay out of the feed.
      await ctx.db.insert("abuseFlags", {
        userId: "u-4", source: "manual", severity: "critical",
        summary: "done", status: "actioned", createdAt: now,
      });
    });

    const a = await t.query(api.admin.metrics.alerts as any, {
      callerExternalId: "ext-admin",
    }) as any;
    expect(a.openAbuseFlags).toBe(3);
    expect(a.topAbuseFlags.map((f: any) => f.severity)).toEqual(["critical", "warn", "info"]);
  });

  it("surfaces open circuit breakers set via setCircuitBreaker", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    await t.run(async (ctx: any) => {
      await ctx.db.insert("platformLevers", {
        key: "main",
        circuitBreakerByModel: {
          "claude-opus-4-6": { state: "open", reason: "provider incident" },
          "other-model": { state: "closed" },
        },
        updatedAt: Date.now(),
      });
    });

    const a = await t.query(api.admin.metrics.alerts as any, {
      callerExternalId: "ext-admin",
    }) as any;
    expect(a.openBreakers).toEqual([
      { modelId: "claude-opus-4-6", reason: "provider incident" },
    ]);
  });
});
