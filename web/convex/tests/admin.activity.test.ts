import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs } from "./auth.helpers";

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

async function seedAudit(
  t: any,
  externalId: string,
  action: string,
  reason: string,
  at: number,
) {
  return t.run(async (ctx: any) => {
    return ctx.db.insert("adminAuditLog", {
      actor: "ext-admin",
      actorEmail: "ext-admin@test",
      action,
      targetType: "user",
      targetId: externalId,
      reason,
      at,
    });
  });
}

describe("admin.users.activity", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.users.activity as any, {
        callerExternalId: "ext-user",
        externalId: "any",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns audit rows for the target in reverse-chronological order", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    const now = Date.now();
    await seedAudit(t, "u-1", "user.credits.grant", "support credit", now - 3000);
    await seedAudit(t, "u-1", "user.plan.change", "upgrade", now - 2000);
    await seedAudit(t, "u-1", "user.suspend", "abuse", now - 1000);
    // Audit on a different user must not leak in.
    await seedAudit(t, "u-2", "user.ban", "spam", now);

    const r = await t.query(api.admin.users.activity as any, {
      callerExternalId: "ext-admin",
      externalId: "u-1",
    }) as any;
    expect(r.rows.length).toBe(3);
    expect(r.rows.map((row: any) => row.action)).toEqual([
      "user.suspend",
      "user.plan.change",
      "user.credits.grant",
    ]);
    expect(r.rows.every((row: any) => row.actorEmail === "ext-admin@test")).toBe(true);
  });
});
