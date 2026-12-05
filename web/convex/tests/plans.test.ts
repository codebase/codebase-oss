import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

describe("plans", () => {
  it("seed creates 5 plans (free, starter, builder, pro, teams)", async () => {
    const t = testAnon();
    const result = await t.mutation(internal.plans.seed as any, {}) as any;
    expect(result.seeded).toBe(5);
    const plans = await t.query(api.plans.list, {});
    expect(plans.length).toBe(5);
    expect(plans.map((p: any) => p.planId).sort()).toEqual([
      "builder",
      "free",
      "pro",
      "starter",
      "teams",
    ]);
  });

  it("seed is idempotent (patches existing)", async () => {
    const t = testAnon();
    await t.mutation(internal.plans.seed as any, {});
    await t.mutation(internal.plans.seed as any, {});
    const plans = await t.query(api.plans.list, {});
    expect(plans.length).toBe(5);
  });

  it("get retrieves plan by planId", async () => {
    const t = testAnon();
    await t.mutation(internal.plans.seed as any, {});
    const plan = await t.query(api.plans.get, { planId: "pro" });
    expect(plan).toMatchObject({
      planId: "pro",
      name: "Pro",
      priceCents: 4900,
      monthlyCredits: 25000,
    });
    for (const field of ["anyModelBuilds", "cheapBuilds", "turnsIncluded", "bonusCredits", "projectCooldownSeconds"]) {
      expect(plan).not.toHaveProperty(field);
    }
    expect(plan!.features!.map((f) => f.label)).toContain("25,000 credits a month");
  });

  it("get returns null for unknown planId", async () => {
    const t = testAnon();
    const plan = await t.query(api.plans.get, { planId: "nonexistent" });
    expect(plan).toBeNull();
  });
});
