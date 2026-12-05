/**
 * admin.levers — defaults, updateGlobal, circuit breakers, model access.
 */
import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

// Identity is carried by the harness now (seedFounder / testAs); this value is
// only the (ignored) legacy callerExternalId arg that validators still require.
const founder = "founder-ext";

describe("admin.levers", () => {
  it("getGlobal returns merged defaults when no row exists", async () => {
    const t = await seedFounder();
    const levers = await t.query(api.admin.levers.getGlobal, {
      callerExternalId: founder,
    });
    expect(levers).not.toHaveProperty("cooldownSecondsByPlan");
    expect(levers.activeProjectCapByPlan.pro).toBe(-1);
    expect(levers.defaultModelAccessAllowed).toBe(true);
    expect(levers.updatedAt).toBeNull();
  });

  it("updateGlobal patches only the supplied fields", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.levers.updateGlobal, {
      callerExternalId: founder,
      patch: { activeProjectCapByPlan: { free: 3 } },
      reason: "be looser",
    });
    const levers = await t.query(api.admin.levers.getGlobal, {
      callerExternalId: founder,
    });
    // Defaults should merge in for other plans.
    expect(levers.activeProjectCapByPlan.free).toBe(3);
    expect(levers.activeProjectCapByPlan.builder).toBe(25);
  });

  it("updateGlobal drops the retired cooldown knob and rejects out-of-range caps", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.levers.updateGlobal, {
      callerExternalId: founder,
      patch: { cooldownSecondsByPlan: { free: 600 } },
      reason: "stale client",
    });
    const row = await t.run(async (ctx: any) => ctx.db.query("platformLevers").first()) as any;
    expect(row).not.toHaveProperty("cooldownSecondsByPlan");
    await expect(
      t.mutation(api.admin.levers.updateGlobal, {
        callerExternalId: founder,
        patch: { activeProjectCapByPlan: { free: 999_999 } },
        reason: "nope",
      }),
    ).rejects.toThrow(/cap/);
  });

  it("setCircuitBreaker records state + reason", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.levers.setCircuitBreaker, {
      callerExternalId: founder,
      modelId: "claude-opus-4-6",
      state: "open",
      reason: "provider 5xx surge",
    });
    const levers = await t.query(api.admin.levers.getGlobal, {
      callerExternalId: founder,
    });
    const b = levers.circuitBreakerByModel["claude-opus-4-6"];
    expect(b.state).toBe("open");
    expect(b.reason).toBe("provider 5xx surge");
  });

  it("updateModelAccess upserts a (plan, model) row", async () => {
    const t = await seedFounder();
    await t.mutation(api.admin.levers.updateModelAccess, {
      callerExternalId: founder,
      planId: "free",
      modelId: "claude-opus-4-6",
      allowed: false,
      reason: "premium gate",
    });
    const rows = await t.query(api.admin.levers.listModelAccess, {
      callerExternalId: founder,
    });
    expect(rows.length).toBe(1);
    expect(rows[0].allowed).toBe(false);
    // Re-upsert toggles the flag.
    await t.mutation(api.admin.levers.updateModelAccess, {
      callerExternalId: founder,
      planId: "free",
      modelId: "claude-opus-4-6",
      allowed: true,
      reason: "lift gate",
    });
    const after = await t.query(api.admin.levers.listModelAccess, {
      callerExternalId: founder,
      planId: "free",
    });
    expect(after[0].allowed).toBe(true);
  });

  it("rejects non-admin callers on read/write", async () => {
    const t = testAs("plain");
    await t.mutation(api.users.getOrCreate, { externalId: "plain" });
    await expect(
      t.query(api.admin.levers.getGlobal, { callerExternalId: "plain" }),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.mutation(api.admin.levers.updateGlobal, {
        callerExternalId: "plain",
        patch: {},
        reason: "x",
      }),
    ).rejects.toThrow(/forbidden/);
  });
});
