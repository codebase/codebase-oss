import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs, seedFounder } from "./auth.helpers";

// Legacy callerExternalId values — kept because validators still require the field.
// The harness carries the real identity; these args are passed through but ignored
// for auth purposes.
const founder = "ext-admin";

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

describe("admin.pricing.updateRetail", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(internal.modelPricing.seed as any, {});
    await seedOperator(t, "ext-user", null);

    await expect(
      t.mutation(api.admin.pricing.updateRetail as any, {
        callerExternalId: "ext-user",
        modelId: "claude-opus-4-6",
        retailInputPerMtok: 10,
        retailOutputPerMtok: 40,
        tier: "premium",
        reason: "test",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("rejects retail below wholesale (guaranteed loss)", async () => {
    const t = await seedFounder(founder, `${founder}@test`);
    await t.mutation(internal.modelPricing.seed as any, {});

    await expect(
      t.mutation(api.admin.pricing.updateRetail as any, {
        callerExternalId: founder,
        // wholesale input=5.0, output=25.0 for claude-opus-4-6
        modelId: "claude-opus-4-6",
        retailInputPerMtok: 1.0,
        retailOutputPerMtok: 2.0,
        tier: "premium",
        reason: "underpriced",
      }),
    ).rejects.toThrow(/below wholesale/);
  });

  it("rejects empty reason", async () => {
    const t = await seedFounder(founder, `${founder}@test`);
    await t.mutation(internal.modelPricing.seed as any, {});

    await expect(
      t.mutation(api.admin.pricing.updateRetail as any, {
        callerExternalId: founder,
        modelId: "claude-opus-4-6",
        retailInputPerMtok: 10,
        retailOutputPerMtok: 40,
        tier: "premium",
        reason: "   ",
      }),
    ).rejects.toThrow(/reason/);
  });

  it("writes retail and records audit with before=null for first insert", async () => {
    const t = await seedFounder(founder, `${founder}@test`);
    await t.mutation(internal.modelPricing.seed as any, {});

    const result = await t.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: founder,
      modelId: "claude-opus-4-6",
      retailInputPerMtok: 10, // 2x markup on 5.0
      retailOutputPerMtok: 50, // 2x markup on 25.0
      tier: "premium",
      reason: "initial seed",
    }) as any;

    expect(result.ok).toBe(true);
    expect(result.markupInputPct).toBeCloseTo(1.0, 3);
    expect(result.markupOutputPct).toBeCloseTo(1.0, 3);

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: founder,
      targetType: "model",
      targetId: "claude-opus-4-6",
    }) as any[];
    expect(audit.length).toBe(1);
    expect(audit[0].action).toBe("pricing.retail.update");
    expect(audit[0].reason).toBe("initial seed");
    expect(audit[0].before).toBeNull();
    expect(audit[0].after).toMatchObject({
      retailInputPerMtok: 10,
      retailOutputPerMtok: 50,
      tier: "premium",
    });
  });

  it("records before/after when updating existing retail", async () => {
    const t = await seedFounder(founder, `${founder}@test`);
    await t.mutation(internal.modelPricing.seed as any, {});

    await t.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: founder,
      modelId: "claude-opus-4-6",
      retailInputPerMtok: 10,
      retailOutputPerMtok: 50,
      tier: "premium",
      reason: "first",
    });
    await t.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: founder,
      modelId: "claude-opus-4-6",
      retailInputPerMtok: 12,
      retailOutputPerMtok: 55,
      tier: "premium",
      reason: "bump",
    });

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: founder,
      targetType: "model",
      targetId: "claude-opus-4-6",
    }) as any[];
    expect(audit.length).toBe(2);
    // list returns newest first
    expect(audit[0].reason).toBe("bump");
    expect(audit[0].before).toMatchObject({ retailInputPerMtok: 10, retailOutputPerMtok: 50 });
    expect(audit[0].after).toMatchObject({ retailInputPerMtok: 12, retailOutputPerMtok: 55 });
  });

  it("staff role is rejected — retail changes are founder-only", async () => {
    const t = testAs("ext-staff");
    await t.mutation(internal.modelPricing.seed as any, {});
    await seedOperator(t, "ext-staff", "staff");

    await expect(
      t.mutation(api.admin.pricing.updateRetail as any, {
        callerExternalId: "ext-staff",
        modelId: "claude-opus-4-6",
        retailInputPerMtok: 10,
        retailOutputPerMtok: 50,
        tier: "premium",
        reason: "staff tier test",
      }),
    ).rejects.toThrow(/founder/);
  });

  it("admin role is rejected — margin-impacting changes are founder-only", async () => {
    const t = testAs("ext-staff-admin");
    await t.mutation(internal.modelPricing.seed as any, {});
    await seedOperator(t, "ext-staff-admin", "admin");

    await expect(
      t.mutation(api.admin.pricing.updateRetail as any, {
        callerExternalId: "ext-staff-admin",
        modelId: "claude-opus-4-6",
        retailInputPerMtok: 10,
        retailOutputPerMtok: 50,
        tier: "premium",
        reason: "admin attempt",
      }),
    ).rejects.toThrow(/founder/);
  });
});

describe("admin.pricing.updateWholesale", () => {
  it("rejects negative wholesale", async () => {
    const t = await seedFounder(founder, `${founder}@test`);
    await t.mutation(internal.modelPricing.seed as any, {});

    await expect(
      t.mutation(api.admin.pricing.updateWholesale as any, {
        callerExternalId: founder,
        modelId: "claude-opus-4-6",
        inputCostPerMtok: -1,
        outputCostPerMtok: 25,
        reason: "typo",
      }),
    ).rejects.toThrow(/negative/);
  });

  it("updates wholesale and recomputes retail markup", async () => {
    const t = await seedFounder(founder, `${founder}@test`);
    await t.mutation(internal.modelPricing.seed as any, {});

    // Seed retail at 2x markup.
    await t.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: founder,
      modelId: "claude-opus-4-6",
      retailInputPerMtok: 10, // wholesale 5.0 → 100% markup
      retailOutputPerMtok: 50, // wholesale 25.0 → 100% markup
      tier: "premium",
      reason: "seed",
    });

    // Bump wholesale; retail markup should now be recomputed to lower.
    await t.mutation(api.admin.pricing.updateWholesale as any, {
      callerExternalId: founder,
      modelId: "claude-opus-4-6",
      inputCostPerMtok: 8,
      outputCostPerMtok: 40,
      reason: "provider hike",
    });

    const rows = await t.query(api.admin.pricing.listModels as any, {
      callerExternalId: founder,
    }) as any[];
    const opus = rows.find((r: any) => r.modelId === "claude-opus-4-6")!;
    // retail unchanged, wholesale up → markup drops
    expect(opus.wholesaleInputPerMtok).toBe(8);
    expect(opus.retailInputPerMtok).toBe(10);
    expect(opus.markupInputPct).toBeCloseTo(0.25, 3); // (10-8)/8
  });
});

describe("admin.pricing.listModels", () => {
  it("rejects non-admin readers (role gate on read path)", async () => {
    const t = testAs("ext-user");
    await t.mutation(internal.modelPricing.seed as any, {});
    await seedOperator(t, "ext-user", null);

    await expect(
      t.query(api.admin.pricing.listModels as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns all wholesale rows including ones without retail", async () => {
    const t = await seedFounder(founder, `${founder}@test`);
    await t.mutation(internal.modelPricing.seed as any, {});

    const rows = await t.query(api.admin.pricing.listModels as any, {
      callerExternalId: founder,
    }) as any[];
    expect(rows.length).toBeGreaterThanOrEqual(14);
    expect(rows.every((r: any) => typeof r.wholesaleInputPerMtok === "number")).toBe(true);
    expect(rows.every((r: any) => r.hasRetail === false)).toBe(true);
  });
});
