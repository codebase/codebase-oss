import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs, seedFounder, testAnon, seedFounderWithBase, TEST_BOOTSTRAP_TOKEN } from "./auth.helpers";

// ─── Shared helpers ────────────────────────────────────────────────────────

/**
 * Directly insert a user row (no auth required). Used in tests that need to
 * pre-seed a user with a specific role before calling auth-gated functions.
 */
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

describe("admin.audit.list", () => {
  it("rejects callers without an admin role", async () => {
    // Authenticated but holds no admin role → should be forbidden.
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);

    await expect(
      t.query(api.admin.audit.list as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns newest entries first and caps at limit", async () => {
    // ext-admin is seeded as founder so requireFounder passes via token identity.
    const t = await seedFounder("ext-admin", "ext-admin@test");
    await t.mutation(internal.modelPricing.seed as any, {});

    // Generate three audit rows via real pricing mutations.
    for (const reason of ["one", "two", "three"]) {
      await t.mutation(api.admin.pricing.updateRetail as any, {
        callerExternalId: "ext-admin",
        modelId: "claude-opus-4-6",
        retailInputPerMtok: 10 + reason.length,
        retailOutputPerMtok: 50 + reason.length,
        tier: "premium",
        reason,
      });
    }

    const all = await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      limit: 10,
    }) as any[];
    expect(all.length).toBe(3);
    expect(all.map((e: any) => e.reason)).toEqual(["three", "two", "one"]);

    const limited = await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      limit: 1,
    }) as any[];
    expect(limited.length).toBe(1);
    expect(limited[0].reason).toBe("three");
  });

  it("filters by actor external id", async () => {
    // Two founders on one database. The audit actor is the *verified* token
    // subject, so bob's change is attributed to bob even though he passes
    // alice's id as the legacy callerExternalId arg — the field is not
    // forgeable from the client.
    const { base, asFounder: asAlice } = await seedFounderWithBase("alice", "alice@test");
    await asAlice.mutation(internal.modelPricing.seed as any, {});
    await seedOperator(base, "bob", "founder");
    const asBob = base.withIdentity({ subject: "bob" });

    await asAlice.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: "alice",
      modelId: "claude-opus-4-6",
      retailInputPerMtok: 10,
      retailOutputPerMtok: 50,
      tier: "premium",
      reason: "alice change",
    });
    await asBob.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: "alice",
      modelId: "claude-sonnet-4-6",
      retailInputPerMtok: 6,
      retailOutputPerMtok: 30,
      tier: "workhorse",
      reason: "bob change",
    });

    const aliceOnly = await asAlice.query(api.admin.audit.list as any, {
      callerExternalId: "alice",
      actor: "alice",
    }) as any[];
    expect(aliceOnly.length).toBe(1);
    expect(aliceOnly[0].reason).toBe("alice change");

    const bobOnly = await asAlice.query(api.admin.audit.list as any, {
      callerExternalId: "alice",
      actor: "bob",
    }) as any[];
    expect(bobOnly.length).toBe(1);
    expect(bobOnly[0].reason).toBe("bob change");
  });

  it("filters by targetType+targetId", async () => {
    const t = await seedFounder("ext-admin", "ext-admin@test");
    await t.mutation(internal.modelPricing.seed as any, {});

    await t.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: "ext-admin",
      modelId: "claude-opus-4-6",
      retailInputPerMtok: 10,
      retailOutputPerMtok: 50,
      tier: "premium",
      reason: "opus",
    });
    await t.mutation(api.admin.pricing.updateRetail as any, {
      callerExternalId: "ext-admin",
      modelId: "claude-sonnet-4-6",
      retailInputPerMtok: 6,
      retailOutputPerMtok: 30,
      tier: "workhorse",
      reason: "sonnet",
    });

    const onlyOpus = await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "model",
      targetId: "claude-opus-4-6",
    }) as any[];
    expect(onlyOpus.length).toBe(1);
    expect(onlyOpus[0].reason).toBe("opus");
  });
});

describe("admin.auth", () => {
  it("me returns null role for non-admin", async () => {
    // me() reads the token identity (ext-user has no role).
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);

    const result = await t.query(api.admin.auth.me as any, { externalId: "ext-user" }) as any;
    expect(result.role).toBeNull();
  });

  it("me returns role for admin", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");

    const result = await t.query(api.admin.auth.me as any, { externalId: "ext-admin" }) as any;
    expect(result.role).toBe("admin");
  });

  it("assignRole bootstrap — first founder self-promotion succeeds", async () => {
    // Token identity = ext-founder; no founder exists yet → bootstrap allows
    // self-promotion to founder.
    const t = testAs("ext-founder");
    await seedOperator(t, "ext-founder", null);

    const result = await t.mutation(api.admin.auth.assignRole as any, {
      callerExternalId: "ext-founder",
      targetExternalId: "ext-founder",
      role: "founder",
      bootstrapToken: TEST_BOOTSTRAP_TOKEN,
    }) as any;
    expect(result.ok).toBe(true);

    const me = await t.query(api.admin.auth.me as any, { externalId: "ext-founder" }) as any;
    expect(me.role).toBe("founder");
  });

  it("assignRole bootstrap — rejects self-promotion to non-founder role", async () => {
    // Bootstrap only allows self-promotion to founder; admin role is rejected.
    const t = testAs("ext-wannabe");
    await seedOperator(t, "ext-wannabe", null);

    await expect(
      t.mutation(api.admin.auth.assignRole as any, {
        callerExternalId: "ext-wannabe",
        targetExternalId: "ext-wannabe",
        role: "admin",
      }),
    ).rejects.toThrow(/bootstrap/);
  });

  it("assignRole bootstrap — rejects hijack (promoting someone else)", async () => {
    // Bootstrap requires caller === target; alice trying to promote bob is rejected.
    const t = testAs("ext-alice");
    await seedOperator(t, "ext-alice", null);
    await seedOperator(t, "ext-bob", null);

    await expect(
      t.mutation(api.admin.auth.assignRole as any, {
        callerExternalId: "ext-alice",
        targetExternalId: "ext-bob",
        role: "founder",
      }),
    ).rejects.toThrow(/bootstrap/);
  });

  it("assignRole post-bootstrap — only founder may assign", async () => {
    // Need two identity-scoped harnesses sharing the same DB:
    // asFounder (ext-founder) and asAdmin (ext-admin).
    const { base, asFounder } = await seedFounderWithBase("ext-founder", "ext-founder@test");
    const asAdmin = base.withIdentity({ subject: "ext-admin" });

    await seedOperator(base, "ext-admin", "admin");
    await seedOperator(base, "ext-target", null);

    // admin cannot promote
    await expect(
      asAdmin.mutation(api.admin.auth.assignRole as any, {
        callerExternalId: "ext-admin",
        targetExternalId: "ext-target",
        role: "staff",
      }),
    ).rejects.toThrow(/founder/);

    // founder can
    const result = await asFounder.mutation(api.admin.auth.assignRole as any, {
      callerExternalId: "ext-founder",
      targetExternalId: "ext-target",
      role: "staff",
    }) as any;
    expect(result.ok).toBe(true);
  });
});
