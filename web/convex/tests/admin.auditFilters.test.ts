import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

/**
 * The operator surfaces added in feature-admin-remaining-pages.md write
 * fourteen distinct targetTypes. Before this, `list` only honoured
 * `targetType` when paired with a `targetId`, so none of them could be
 * browsed — an audit trail nobody can query is evidence in name only.
 */
async function seedEntries(t: any) {
  await t.run(async (ctx: any) => {
    const rows = [
      { action: "privacy.request.resolve.export", targetType: "privacyRequest", targetId: "p1" },
      { action: "privacy.request.resolve.delete_account", targetType: "privacyRequest", targetId: "p2" },
      { action: "moderation.site.takedown", targetType: "publishedProject", targetId: "s1" },
      { action: "moderation.prompt.unshare", targetType: "prompt", targetId: "pr1" },
      { action: "access.apiKey.revoke", targetType: "apiKey", targetId: "k1" },
      { action: "billing.topup.reverse", targetType: "creditTopup", targetId: "t1" },
    ];
    let at = Date.now();
    for (const r of rows) {
      await ctx.db.insert("adminAuditLog", {
        actor: "ext-admin",
        actorEmail: "a@test.com",
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        reason: "test",
        at: at++,
      });
    }
  });
}

describe("admin.audit.list filtering", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.audit.list as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("filters by targetType alone, without needing a targetId", async () => {
    const t = await seedFounder("ext-admin");
    await seedEntries(t);

    const rows = (await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "privacyRequest",
    })) as any[];

    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.targetType === "privacyRequest")).toBe(true);
  });

  it("still narrows to a single row when targetId is supplied too", async () => {
    const t = await seedFounder("ext-admin");
    await seedEntries(t);

    const rows = (await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "privacyRequest",
      targetId: "p2",
    })) as any[];
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("privacy.request.resolve.delete_account");
  });

  it("filters by action prefix so a whole surface can be reviewed at once", async () => {
    const t = await seedFounder("ext-admin");
    await seedEntries(t);

    const all = (await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      actionPrefix: "moderation.",
    })) as any[];
    expect(all.map((r) => r.action).sort()).toEqual([
      "moderation.prompt.unshare",
      "moderation.site.takedown",
    ]);

    const narrower = (await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      actionPrefix: "moderation.site.",
    })) as any[];
    expect(narrower).toHaveLength(1);
  });

  it("respects the requested limit after filtering", async () => {
    const t = await seedFounder("ext-admin");
    await seedEntries(t);
    const rows = (await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "privacyRequest",
      limit: 1,
    })) as any[];
    expect(rows).toHaveLength(1);
  });

  it("returns an empty list rather than everything when nothing matches", async () => {
    const t = await seedFounder("ext-admin");
    await seedEntries(t);
    const rows = (await t.query(api.admin.audit.list as any, {
      callerExternalId: "ext-admin",
      targetType: "somethingElse",
    })) as any[];
    expect(rows).toEqual([]);
  });
});

describe("admin.audit.targetTypes", () => {
  it("builds the filter menu from what has actually been written", async () => {
    const t = await seedFounder("ext-admin");
    await seedEntries(t);

    const res = (await t.query(api.admin.audit.targetTypes as any, {
      callerExternalId: "ext-admin",
    })) as any;

    // Most-used first, so the menu leads with what an operator reviews often.
    expect(res.types[0]).toEqual({ targetType: "privacyRequest", count: 2 });
    expect(res.types.map((t2: any) => t2.targetType).sort()).toEqual([
      "apiKey",
      "creditTopup",
      "privacyRequest",
      "prompt",
      "publishedProject",
    ]);
    expect(res.truncated).toBe(false);
  });

  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.audit.targetTypes as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });
});
