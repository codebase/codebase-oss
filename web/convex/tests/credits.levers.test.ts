/**
 * Integration: credits.checkBuildAllowed composes the lever gate so a
 * circuit-open model or a project cap denies a build with a lever verdict
 * instead of the credit message.
 */
import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs, seedFounder } from "./auth.helpers";

// Identity is carried by the harness now (seedFounder / testAs); this value is
// only the (ignored) legacy callerExternalId arg that validators still require.
const founder = "founder-ext";

async function seedUserAndPricing(t: any, userId: string) {
  await t.mutation(api.modelPricing.upsert, {
    modelId: "cheap-model",
    provider: "test",
    inputCostPerMtok: 0.1,
    outputCostPerMtok: 0.4,
    isCheap: true,
    isFree: false,
  });
  await t.mutation(api.modelPricing.upsert, {
    modelId: "expensive-model",
    provider: "test",
    inputCostPerMtok: 5,
    outputCostPerMtok: 25,
    isCheap: false,
    isFree: false,
  });
  await t.mutation(internal.credits.ensureUser, { userId });
}

describe("credits.checkBuildAllowed composes levers", () => {
  it("returns code:circuit-open when the target model's breaker is open", async () => {
    const t = await seedFounder();
    await seedUserAndPricing(t, "u-1");

    await t.mutation(api.admin.levers.setCircuitBreaker as any, {
      callerExternalId: founder,
      modelId: "expensive-model",
      state: "open",
      reason: "provider incident",
    });

    const result = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u-1",
      modelId: "expensive-model",
    }) as any;
    expect(result.allowed).toBe(false);
    expect(result.code).toBe("circuit-open");
  });

  it("admission records the attempt without imposing a cooldown", async () => {
    const t = testAs("u-1");
    await seedUserAndPricing(t, "u-1");

    await t.mutation(internal.credits.reserveBuild, { userId: "u-1", modelId: "cheap-model", sessionId: "s-1" });
    const state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.lastBuildAt).toBeTypeOf("number");
    expect(state.currentCooldownEndsAt).toBeUndefined();
    const next = await t.query(internal.credits.checkBuildAllowed, { userId: "u-1", modelId: "cheap-model" }) as any;
    expect(next.allowed).toBe(true);
  });

  it("lets inference bypass web-build project caps", async () => {
    const t = await seedFounder();
    await seedUserAndPricing(t, "u-1");

    await t.mutation(api.admin.levers.updateGlobal as any, {
      callerExternalId: founder,
      patch: { activeProjectCapByPlan: { free: 0 } },
      reason: "test inference isolation",
    });
    await t.mutation(internal.admin.levers.recordBuildAttempt as any, {
      userId: "u-1",
      planId: "free",
    });

    const result = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u-1",
      modelId: "cheap-model",
      usageKind: "inference",
    }) as any;
    expect(result.allowed).toBe(true);
  });

  it("does not record a build attempt or create cooldown for inference", async () => {
    const t = testAs("u-1");
    await seedUserAndPricing(t, "u-1");

    await t.mutation(internal.credits.reserveBuild, {
      userId: "u-1",
      modelId: "cheap-model",
      usageKind: "inference",
      sessionId: "cli-1",
    });

    const state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state?.currentCooldownEndsAt).toBeUndefined();
    expect(state?.lastBuildAt).toBeUndefined();
  });

  it("allows metered inference on the same credit balance as builds", async () => {
    const t = testAs("u-1");
    await seedUserAndPricing(t, "u-1");

    const result = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u-1",
      modelId: "cheap-model",
      usageKind: "inference",
    }) as any;
    expect(result.allowed).toBe(true);
    expect(result.creditsRemaining).toBe(1000);
  });

  it("returns code:project-cap when activeProjectCount exceeds plan cap", async () => {
    const t = await seedFounder();
    await seedUserAndPricing(t, "u-1");

    // The project being built already occupies the allowed slot. A second
    // active project is what pushes the user over the cap.
    await t.mutation(api.admin.levers.updateGlobal as any, {
      callerExternalId: founder,
      patch: { activeProjectCapByPlan: { free: 1 } },
      reason: "test",
    });
    await t.mutation(internal.admin.levers.bumpActiveProjectCount as any, {
      userId: "u-1",
      delta: 1,
    });

    const atCap = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u-1",
      modelId: "cheap-model",
    }) as any;
    expect(atCap.allowed).toBe(true);

    const prospective = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u-1",
      modelId: "cheap-model",
      prospectiveProject: true,
    }) as any;
    expect(prospective.allowed).toBe(false);
    expect(prospective.code).toBe("project-cap");

    await t.mutation(internal.admin.levers.bumpActiveProjectCount as any, {
      userId: "u-1",
      delta: 1,
    });

    const result = await t.query(internal.credits.checkBuildAllowed, {
      userId: "u-1",
      modelId: "cheap-model",
    }) as any;
    expect(result.allowed).toBe(false);
    expect(result.code).toBe("project-cap");
  });
});

describe("projects.create bumps activeProjectCount", () => {
  it("increments on create and decrements on terminal status transition", async () => {
    const t = testAs("u-1");
    await t.mutation(api.projects.create, {
      projectId: "p-1",
      uuid: "uuid-1",
      userId: "u-1",
      sessionId: "s-1",
      slug: "demo",
      projectDir: "/tmp/demo",
      type: "next",
    });
    let state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(1);

    // Status transitions among in-flight values do NOT double-decrement.
    await t.mutation(api.projects.updateStatus, {
      projectId: "p-1",
      status: "building",
      userId: "u-1",
    });
    state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(1);

    // Terminal status releases the slot.
    await t.mutation(api.projects.updateStatus, {
      projectId: "p-1",
      status: "ready",
      userId: "u-1",
    });
    state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(0);

    // Re-settle into ready from ready stays at 0 (no second decrement).
    await t.mutation(api.projects.updateStatus, {
      projectId: "p-1",
      status: "ready",
      userId: "u-1",
    });
    state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(0);
  });

  it("treats completed as terminal", async () => {
    const t = testAs("u-1");
    await t.mutation(api.projects.create, {
      projectId: "p-completed",
      uuid: "uuid-completed",
      userId: "u-1",
      sessionId: "s-completed",
      slug: "completed-demo",
      projectDir: "/tmp/completed-demo",
      type: "next",
    });

    await t.mutation(api.projects.updateStatus, {
      projectId: "p-completed",
      status: "completed",
      userId: "u-1",
    });

    const state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(0);
  });

  it("reconciles drift and ignores abandoned projects on the next create", async () => {
    const t = testAs("u-1");
    await t.mutation(api.projects.create, {
      projectId: "p-stale",
      uuid: "uuid-stale",
      userId: "u-1",
      sessionId: "s-stale",
      slug: "stale-demo",
      projectDir: "/tmp/stale-demo",
      type: "next",
    });
    await t.run(async (ctx: any) => {
      const project = await ctx.db
        .query("projects")
        .withIndex("by_projectId", (q: any) => q.eq("projectId", "p-stale"))
        .unique();
      const state = await ctx.db
        .query("userRateState")
        .withIndex("by_userId", (q: any) => q.eq("userId", "u-1"))
        .unique();
      await ctx.db.patch(project._id, { updatedAt: Date.now() - 2 * 60 * 60 * 1000 });
      await ctx.db.patch(state._id, { activeProjectCount: 120 });
    });

    await t.mutation(api.projects.create, {
      projectId: "p-fresh",
      uuid: "uuid-fresh",
      userId: "u-1",
      sessionId: "s-fresh",
      slug: "fresh-demo",
      projectDir: "/tmp/fresh-demo",
      type: "next",
    });

    const state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(1);
  });

  it("reconciles at build start and releases slots on preview terminal states", async () => {
    const t = testAs("u-1");
    await t.mutation(api.projects.create, {
      projectId: "p-lifecycle",
      uuid: "uuid-lifecycle",
      userId: "u-1",
      sessionId: "s-lifecycle",
      slug: "lifecycle-demo",
      projectDir: "/tmp/lifecycle-demo",
      type: "static",
    });
    await t.run(async (ctx: any) => {
      const state = await ctx.db
        .query("userRateState")
        .withIndex("by_userId", (q: any) => q.eq("userId", "u-1"))
        .unique();
      await ctx.db.patch(state._id, { activeProjectCount: 120 });
    });

    await t.mutation(internal.projects.setLatestBuildId, {
      projectId: "p-lifecycle",
      buildId: "build-1",
    });
    let state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(1);

    await t.mutation(internal.projects.setPreviewState, {
      projectId: "p-lifecycle",
      previewState: {
        status: "failed",
        error: { reason: "unknown", hint: "QA failed" },
        buildId: "build-1",
        validatedAt: Date.now(),
      },
    });
    state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(0);

    await t.mutation(internal.projects.setLatestBuildId, {
      projectId: "p-lifecycle",
      buildId: "build-2",
    });
    state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(1);

    await t.mutation(internal.projects.setPreviewState, {
      projectId: "p-lifecycle",
      previewState: {
        status: "ready",
        entry: "index.html",
        baseDir: "",
        proxyMode: false,
        buildId: "build-2",
        validatedAt: Date.now(),
      },
    });
    state = await t.run(async (ctx: any) =>
      ctx.db.query("userRateState").withIndex("by_userId", (q: any) => q.eq("userId", "u-1")).unique(),
    ) as any;
    expect(state.activeProjectCount).toBe(0);
  });
});
