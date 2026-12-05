import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs } from "./auth.helpers";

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

async function seedPlan(
  t: any,
  planId: string,
  priceCents: number,
) {
  return t.run(async (ctx) => {
    return ctx.db.insert("plans", {
      planId,
      name: planId,
      priceCents,
      monthlyCredits: 1000,
    });
  });
}

async function seedCredits(
  t: any,
  userId: string,
  planId: string,
  opts: {
    billingStatus?: "active" | "past_due" | "paused";
    billingStatusUpdatedAt?: number;
    periodStart?: number;
  } = {},
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("userCredits", {
      userId,
      planId,
      creditsRemaining: 1000,
      periodStart: opts.periodStart ?? now,
      periodEnd: (opts.periodStart ?? now) + 30 * DAY_MS,
      updatedAt: now,
      billingStatus: opts.billingStatus ?? "active",
      billingStatusUpdatedAt: opts.billingStatusUpdatedAt,
    });
  });
}

async function seedFailedProject(
  t: any,
  userId: string,
  projectId: string,
  reason:
    | "build-error"
    | "missing-entry"
    | "browser-runtime-error" = "build-error",
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("projects", {
      projectId,
      uuid: `uuid-${projectId}`,
      userId,
      sessionId: `s-${userId}`,
      slug: `slug-${projectId}`,
      projectDir: `/tmp/${projectId}`,
      type: "static",
      status: "failed",
      visibility: "private" as const,
      buildCount: 1,
      createdAt: now - DAY_MS,
      updatedAt: now,
      previewState: {
        status: "failed" as const,
        error: {
          reason,
          hint: `fix ${reason}`,
          buildLog: `error log for ${reason}`,
        },
        buildId: `b-${projectId}`,
        validatedAt: now,
      },
    });
  });
}

describe("admin.lifecycle.mrrWaterfall", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.lifecycle.mrrWaterfall as any, {
        callerExternalId: "ext-user",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("counts new MRR for credits with periodStart in window", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    await seedPlan(t, "starter", 1900);
    await seedCredits(t, "u-1", "starter", { periodStart: Date.now() - DAY_MS });

    const r = await t.query(api.admin.lifecycle.mrrWaterfall as any, {
      callerExternalId: "ext-admin",
      period: "month" as const,
    }) as any;
    expect(r.newCents).toBe(1900);
    expect(r.churnCents).toBe(0);
    expect(r.netCents).toBe(1900);
  });

  it("computes expansion and contraction from plan-change audit rows", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    await seedPlan(t, "starter", 1900);
    await seedPlan(t, "pro", 4900);
    const now = Date.now();
    await t.run(async (ctx: any) => {
      // Upgrade: starter → pro (+3000)
      await ctx.db.insert("adminAuditLog", {
        actor: "ext-admin",
        action: "user.plan.change",
        targetType: "user",
        targetId: "u-1",
        before: { planId: "starter" },
        after: { planId: "pro" },
        reason: "upgrade",
        at: now - DAY_MS,
      });
      // Downgrade: pro → starter (-3000)
      await ctx.db.insert("adminAuditLog", {
        actor: "ext-admin",
        action: "user.plan.change",
        targetType: "user",
        targetId: "u-2",
        before: { planId: "pro" },
        after: { planId: "starter" },
        reason: "downgrade",
        at: now - 2 * DAY_MS,
      });
    });

    const r = await t.query(api.admin.lifecycle.mrrWaterfall as any, {
      callerExternalId: "ext-admin",
      period: "month" as const,
    }) as any;
    expect(r.expansionCents).toBe(3000);
    expect(r.contractionCents).toBe(3000);
  });
});

describe("admin.lifecycle.errorClusters", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.lifecycle.errorClusters as any, {
        callerExternalId: "ext-user",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("groups failed projects by reason and counts distinct users", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    await seedFailedProject(t, "u-a", "p-1", "build-error");
    await seedFailedProject(t, "u-a", "p-2", "build-error");
    await seedFailedProject(t, "u-b", "p-3", "build-error");
    await seedFailedProject(t, "u-c", "p-4", "missing-entry");

    const r = await t.query(api.admin.lifecycle.errorClusters as any, {
      callerExternalId: "ext-admin",
    }) as any;
    expect(r.totalFailures).toBe(4);
    const buildError = r.clusters.find((c: any) => c.reason === "build-error");
    expect(buildError).toBeDefined();
    expect(buildError.count).toBe(3);
    expect(buildError.affectedUsers).toBe(2);
    const missing = r.clusters.find((c: any) => c.reason === "missing-entry");
    expect(missing).toBeDefined();
    expect(missing.count).toBe(1);
    expect(missing.affectedUsers).toBe(1);
    // Sorted by count descending.
    expect(r.clusters[0].reason).toBe("build-error");
  });
});
