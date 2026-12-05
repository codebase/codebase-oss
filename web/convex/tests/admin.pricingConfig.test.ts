import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs, testAnon } from "./auth.helpers";

// Legacy callerExternalId values kept for call-site compatibility (ignored by the
// hardened functions; identity comes from ctx.auth via the harness).
const admin = "ext-admin";
const user = "ext-user";

/** Seed a user row directly in the DB with the given role (or no role). */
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

const baseConfig = {
  promoCode: "launch",
  annualBonusPct: 20,
  monthlySavingsLabel: "Save 25%",
  annualDiscountCopy: "Save big with annual",
  founderBannerTitle: "Early supporter",
  founderBannerCopy: "Lifetime founder pricing",
  heroEyebrow: "Pricing",
  heroTitle: "Pick a tier.",
  heroSubtitle: "Honest, usage-based.",
};

describe("admin.pricingConfig.get", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs(user);
    await seedOperator(t, user, null);
    await expect(
      t.query(api.admin.pricingConfig.get as any, { callerExternalId: user }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns DEFAULTS when table is empty (admin read)", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");
    const row = await t.query(api.admin.pricingConfig.get as any, {
      callerExternalId: admin,
    }) as any;
    // Defaults include promoCode="based" per implementation.
    expect(row.promoCode).toBe("based");
    expect(row.annualBonusPct).toBe(20);
    expect(row.heroEyebrow).toBe("Pricing");
  });

  it("returns stored row after update", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");
    await t.mutation(api.admin.pricingConfig.update as any, {
      callerExternalId: admin,
      ...baseConfig,
      reason: "initial setup",
    });

    const row = await t.query(api.admin.pricingConfig.get as any, {
      callerExternalId: admin,
    }) as any;
    expect(row.promoCode).toBe("launch");
  });
});

describe("admin.pricingConfig.getPublic", () => {
  it("is unauthenticated and returns defaults for empty table", async () => {
    const t = testAnon();
    const row = await t.query(api.admin.pricingConfig.getPublic as any, {}) as any;
    expect(row.promoCode).toBe("based");
    expect(row.founderBannerTitle).toBe("Beta pricing");
  });

  it("normalizes the legacy founder-scarcity seed for public reads", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");
    await t.mutation(api.admin.pricingConfig.update as any, {
      callerExternalId: admin,
      ...baseConfig,
      founderBannerTitle: "Founder promo",
      founderBannerCopy:
        "Early adopters get 40-50% off every paid plan, locked in for the lifetime of your subscription.",
      reason: "legacy seed",
    });

    const row = await t.query(api.admin.pricingConfig.getPublic as any, {}) as any;
    expect(row.founderBannerTitle).toBe("Beta pricing");
    expect(row.founderBannerCopy).toContain("No promo code or annual commitment required.");
  });

  it("normalizes the retired turn-based annual message for public reads", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");
    await t.mutation(api.admin.pricingConfig.update as any, {
      callerExternalId: admin,
      ...baseConfig,
      annualDiscountCopy: "Save 25% + 20% more turns & credits with annual",
      reason: "legacy seed",
    });

    const row = await t.query(api.admin.pricingConfig.getPublic as any, {}) as any;
    expect(row.annualDiscountCopy).toContain("successful builds & credits");
  });
});

describe("admin.pricingConfig.update", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs(user);
    await seedOperator(t, user, null);
    await expect(
      t.mutation(api.admin.pricingConfig.update as any, {
        callerExternalId: user,
        ...baseConfig,
        reason: "test",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("rejects blank reason", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");
    await expect(
      t.mutation(api.admin.pricingConfig.update as any, {
        callerExternalId: admin,
        ...baseConfig,
        reason: "  ",
      }),
    ).rejects.toThrow(/reason/);
  });

  it("rejects annualBonusPct out of [0, 100]", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");
    await expect(
      t.mutation(api.admin.pricingConfig.update as any, {
        callerExternalId: admin,
        ...baseConfig,
        annualBonusPct: 101,
        reason: "too much",
      }),
    ).rejects.toThrow(/annualBonusPct/);
    await expect(
      t.mutation(api.admin.pricingConfig.update as any, {
        callerExternalId: admin,
        ...baseConfig,
        annualBonusPct: -5,
        reason: "negative",
      }),
    ).rejects.toThrow(/annualBonusPct/);
  });

  it("creates config row and logs pricing.config.create", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");

    await t.mutation(api.admin.pricingConfig.update as any, {
      callerExternalId: admin,
      ...baseConfig,
      reason: "first write",
    });

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: admin,
      targetType: "config",
    }) as any[];
    expect(audit[0].action).toBe("pricing.config.create");
    expect(audit[0].before).toBeNull();
  });

  it("updates existing config and logs pricing.config.update with diff", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");

    await t.mutation(api.admin.pricingConfig.update as any, {
      callerExternalId: admin,
      ...baseConfig,
      reason: "first write",
    });
    await t.mutation(api.admin.pricingConfig.update as any, {
      callerExternalId: admin,
      ...baseConfig,
      promoCode: "different",
      reason: "promo change",
    });

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: admin,
      targetType: "config",
    }) as any[];
    // newest first
    expect(audit[0].action).toBe("pricing.config.update");
    expect((audit[0].before as any).promoCode).toBe("launch");
    expect((audit[0].after as any).promoCode).toBe("different");
  });
});

describe("admin.pricingConfig FAQ", () => {
  it("faqList rejects non-admin", async () => {
    const t = testAs(user);
    await seedOperator(t, user, null);
    await expect(
      t.query(api.admin.pricingConfig.faqList as any, { callerExternalId: user }),
    ).rejects.toThrow(/forbidden/);
  });

  it("faqListPublic hides inactive entries and returns sorted", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");

    await t.mutation(api.admin.pricingConfig.faqUpsert as any, {
      callerExternalId: admin,
      question: "b?",
      answer: "yes.",
      sortOrder: 2,
      isActive: true,
      reason: "seed",
    });
    await t.mutation(api.admin.pricingConfig.faqUpsert as any, {
      callerExternalId: admin,
      question: "a?",
      answer: "yes.",
      sortOrder: 1,
      isActive: true,
      reason: "seed",
    });
    await t.mutation(api.admin.pricingConfig.faqUpsert as any, {
      callerExternalId: admin,
      question: "hidden?",
      answer: "yes.",
      sortOrder: 0,
      isActive: false,
      reason: "seed",
    });

    const publicFaq = await t.query(api.admin.pricingConfig.faqListPublic as any, {}) as any[];
    expect(publicFaq.map((f: any) => f.question)).toEqual(["a?", "b?"]);
  });

  it("faqUpsert rejects empty question or answer", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");
    await expect(
      t.mutation(api.admin.pricingConfig.faqUpsert as any, {
        callerExternalId: admin,
        question: "   ",
        answer: "answer",
        sortOrder: 1,
        isActive: true,
        reason: "test",
      }),
    ).rejects.toThrow(/question and answer/);
  });

  it("faqUpsert (create + update) + faqDelete logs correct actions", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");

    const created = await t.mutation(api.admin.pricingConfig.faqUpsert as any, {
      callerExternalId: admin,
      question: "original q?",
      answer: "original a",
      sortOrder: 1,
      isActive: true,
      reason: "create",
    }) as any;

    await t.mutation(api.admin.pricingConfig.faqUpsert as any, {
      callerExternalId: admin,
      id: created.id,
      question: "updated q?",
      answer: "updated a",
      sortOrder: 1,
      isActive: true,
      reason: "update",
    });

    await t.mutation(api.admin.pricingConfig.faqDelete as any, {
      callerExternalId: admin,
      id: created.id,
      reason: "remove",
    });

    const audit = await t.query(api.admin.audit.list as any, {
      callerExternalId: admin,
      targetType: "faq",
    }) as any[];
    const actions = audit.map((a: any) => a.action);
    // Newest-first: delete, update, create.
    expect(actions).toEqual([
      "pricing.faq.delete",
      "pricing.faq.update",
      "pricing.faq.create",
    ]);
  });

  it("faqReorder updates sortOrder in bulk", async () => {
    const t = testAs(admin);
    await seedOperator(t, admin, "admin");

    const a = await t.mutation(api.admin.pricingConfig.faqUpsert as any, {
      callerExternalId: admin,
      question: "a?", answer: "a",
      sortOrder: 1, isActive: true, reason: "seed",
    }) as any;
    const b = await t.mutation(api.admin.pricingConfig.faqUpsert as any, {
      callerExternalId: admin,
      question: "b?", answer: "b",
      sortOrder: 2, isActive: true, reason: "seed",
    }) as any;

    await t.mutation(api.admin.pricingConfig.faqReorder as any, {
      callerExternalId: admin,
      order: [
        { id: a.id, sortOrder: 99 },
        { id: b.id, sortOrder: 1 },
      ],
      reason: "swap",
    });

    const list = await t.query(api.admin.pricingConfig.faqList as any, {
      callerExternalId: admin,
    }) as any[];
    expect(list.map((r: any) => r.question)).toEqual(["b?", "a?"]);
  });
});
