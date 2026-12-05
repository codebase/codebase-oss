import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs, seedFounder, testAnon } from "./auth.helpers";

const baseUpsertArgs = {
  planId: "starter",
  name: "Starter",
  priceCents: 1000,
  monthlyCredits: 10000,
  reason: "test",
};

describe("admin.plans.list", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "ext-user@test" });
    await expect(
      t.query(api.admin.plans.list as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns plans ordered by sortOrder, falling back to high default", async () => {
    const t = await seedFounder("ext-admin");
    await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", planId: "b", sortOrder: 2 });
    await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", planId: "a", sortOrder: 1 });
    await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", planId: "z" }); // no sortOrder

    const rows = await t.query(api.admin.plans.list as any, { callerExternalId: "ext-admin" }) as any[];
    expect(rows.map((r: any) => r.planId)).toEqual(["a", "b", "z"]);
  });
});

describe("admin.plans.listPublic", () => {
  it("hides plans with isVisible=false", async () => {
    const t = await seedFounder("ext-admin");
    await t.mutation(api.admin.plans.upsert as any, {
      ...baseUpsertArgs, callerExternalId: "ext-admin", planId: "visible", isVisible: true, sortOrder: 1,
    });
    await t.mutation(api.admin.plans.upsert as any, {
      ...baseUpsertArgs, callerExternalId: "ext-admin", planId: "hidden", isVisible: false, sortOrder: 2,
    });

    const publicPlans = await t.query(api.admin.plans.listPublic as any, {}) as any[];
    expect(publicPlans.map((p: any) => p.planId)).toEqual(["visible"]);
  });

  it("returns empty array when no plans seeded (caller page falls back)", async () => {
    const t = testAnon();
    const rows = await t.query(api.admin.plans.listPublic as any, {}) as any[];
    expect(rows).toEqual([]);
  });
});

describe("admin.plans.upsert", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "ext-user@test" });
    await expect(
      t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("rejects negative priceCents", async () => {
    const t = await seedFounder("ext-admin");
    await expect(
      t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", priceCents: -1 }),
    ).rejects.toThrow(/priceCents/);
  });

  it("rejects negative monthlyCredits", async () => {
    const t = await seedFounder("ext-admin");
    await expect(
      t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", monthlyCredits: -10 }),
    ).rejects.toThrow(/monthlyCredits/);
  });

  it("rejects blank reason", async () => {
    const t = await seedFounder("ext-admin");
    await expect(
      t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", reason: "   " }),
    ).rejects.toThrow(/reason/);
  });

  it("creates a plan and logs plan.create with before=null", async () => {
    const t = await seedFounder("ext-admin");

    const result = await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin" }) as any;
    expect(result).toMatchObject({ ok: true, planId: "starter", created: true });

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "plan",
      targetId: "starter",
    }) as any[];
    expect(audit.length).toBe(1);
    expect(audit[0].action).toBe("plan.create");
    expect(audit[0].before).toBeNull();
    expect(audit[0].after).toMatchObject({ planId: "starter", name: "Starter" });
  });

  it("updates an existing plan and logs plan.update with before+after", async () => {
    const t = await seedFounder("ext-admin");

    await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", reason: "create" });
    const result = await t.mutation(api.admin.plans.upsert as any, {
      ...baseUpsertArgs,
      callerExternalId: "ext-admin",
      priceCents: 1500,
      reason: "bump price",
    }) as any;
    expect(result).toMatchObject({ created: false });

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "plan",
      targetId: "starter",
    }) as any[];
    // newest first
    expect(audit[0].action).toBe("plan.update");
    expect((audit[0].before as any).priceCents).toBe(1000);
    expect((audit[0].after as any).priceCents).toBe(1500);
  });
});

describe("admin.plans.remove", () => {
  it("404s on unknown planId", async () => {
    const t = await seedFounder("ext-admin");
    await expect(
      t.mutation(api.admin.plans.remove as any, {
        callerExternalId: "ext-admin",
        planId: "nope",
        reason: "cleanup",
      }),
    ).rejects.toThrow(/not found/);
  });

  it("deletes a plan and logs plan.delete with before snapshot", async () => {
    const t = await seedFounder("ext-admin");
    await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin" });

    await t.mutation(api.admin.plans.remove as any, {
      callerExternalId: "ext-admin",
      planId: "starter",
      reason: "retired tier",
    });

    const rows = await t.query(api.admin.plans.list as any, { callerExternalId: "ext-admin" }) as any[];
    expect(rows.length).toBe(0);

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "plan",
      targetId: "starter",
    }) as any[];
    expect(audit[0].action).toBe("plan.delete");
    expect((audit[0].before as any).name).toBe("Starter");
    expect(audit[0].after).toBeNull();
  });
});

describe("admin.plans.reorder", () => {
  it("shifts sortOrder in bulk and logs plan.reorder", async () => {
    const t = await seedFounder("ext-admin");

    await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", planId: "a", sortOrder: 1 });
    await t.mutation(api.admin.plans.upsert as any, { ...baseUpsertArgs, callerExternalId: "ext-admin", planId: "b", sortOrder: 2 });

    await t.mutation(api.admin.plans.reorder as any, {
      callerExternalId: "ext-admin",
      order: [
        { planId: "a", sortOrder: 10 },
        { planId: "b", sortOrder: 5 },
      ],
      reason: "swap",
    });

    const rows = await t.query(api.admin.plans.list as any, { callerExternalId: "ext-admin" }) as any[];
    expect(rows.map((r: any) => r.planId)).toEqual(["b", "a"]);

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "plan",
      targetId: "*",
    }) as any[];
    expect(audit[0].action).toBe("plan.reorder");
  });

  it("silently ignores unknown planIds in reorder batch", async () => {
    const t = await seedFounder("ext-admin");
    // No plans exist — reorder should not throw, just no-op.
    const result = await t.mutation(api.admin.plans.reorder as any, {
      callerExternalId: "ext-admin",
      order: [{ planId: "ghost", sortOrder: 1 }],
      reason: "test",
    }) as any;
    expect(result.ok).toBe(true);
  });
});
