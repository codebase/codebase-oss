import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

async function seedEntry(t: any, over: Record<string, unknown> = {}) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("waitlist", {
      email: "someone@test.com",
      status: "pending",
      source: "landing",
      createdAt: Date.now(),
      ...over,
    }),
  );
}

describe("admin.invites.waitlist", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.invites.waitlist as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("counts by status and ranks acquisition sources", async () => {
    const t = await seedFounder("ext-admin");
    await seedEntry(t, { email: "a@test.com", status: "pending", source: "landing" });
    await seedEntry(t, { email: "b@test.com", status: "confirmed", source: "landing" });
    await seedEntry(t, { email: "c@test.com", status: "invited", source: "twitter" });

    const data = (await t.query(api.admin.invites.waitlist as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(data.counts).toEqual({ pending: 1, confirmed: 1, invited: 1 });
    expect(data.bySource[0]).toEqual({ source: "landing", count: 2 });

    const pending = (await t.query(api.admin.invites.waitlist as any, {
      callerExternalId: "ext-admin",
      status: "pending",
    })) as any;
    expect(pending.rows.map((r: any) => r.email)).toEqual(["a@test.com"]);
    // Counts stay whole-list even when the rows are filtered.
    expect(pending.counts.invited).toBe(1);
  });
});

describe("admin.invites.markInvited", () => {
  it("mints a real invite code so the label cannot outrun the entitlement", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedEntry(t);

    const res = (await t.mutation(api.admin.invites.markInvited as any, {
      callerExternalId: "ext-admin",
      waitlistId: id,
      reason: "founder cohort batch 3",
    })) as any;

    expect(res.changed).toBe(true);
    expect(res.code).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{8}$/);

    const { entry, codes, audit } = await t.run(async (ctx: any) => ({
      entry: await ctx.db.get(id),
      codes: await ctx.db.query("inviteCodes").collect(),
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));

    expect(entry.status).toBe("invited");
    expect(codes).toHaveLength(1);
    expect(codes[0].code).toBe(res.code);
    expect(codes[0].usedBy).toBeUndefined();

    const row = audit.find((a: any) => a.action === "waitlist.invite");
    expect(row.before.status).toBe("pending");
    expect(row.after.code).toBe(res.code);
    expect(row.reason).toBe("founder cohort batch 3");
  });

  it("is idempotent — re-inviting mints no second code", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedEntry(t);
    const args = { callerExternalId: "ext-admin", waitlistId: id, reason: "batch" };

    await t.mutation(api.admin.invites.markInvited as any, args);
    const again = (await t.mutation(api.admin.invites.markInvited as any, args)) as any;

    expect(again.changed).toBe(false);
    expect(again.code).toBeNull();
    const codes = await t.run(async (ctx: any) => ctx.db.query("inviteCodes").collect());
    expect(codes).toHaveLength(1);
  });

  it("rejects a blank reason", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedEntry(t);
    await expect(
      t.mutation(api.admin.invites.markInvited as any, {
        callerExternalId: "ext-admin",
        waitlistId: id,
        reason: "  ",
      }),
    ).rejects.toThrow(/reason required/);
  });
});
