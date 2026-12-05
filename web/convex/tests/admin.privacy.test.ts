import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, seedFounderWithBase, testAs } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;

async function seedRequest(
  t: any,
  opts: {
    externalId: string;
    requestType: "export" | "delete_account";
    status?: "pending_review" | "completed";
    ageDays?: number;
    snapshot?: unknown;
  },
) {
  return await t.run(async (ctx: any) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q: any) => q.eq("externalId", opts.externalId))
      .unique();
    return await ctx.db.insert("privacyRequests", {
      userId: user._id,
      externalId: opts.externalId,
      requestType: opts.requestType,
      status: opts.status ?? "pending_review",
      requestedAt: Date.now() - (opts.ageDays ?? 0) * DAY,
      retentionNotice: "Billing records retained 7 years.",
      snapshot: opts.snapshot,
    });
  });
}

describe("admin.privacy.queue", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.privacy.queue as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("never returns the snapshot payload, only its presence and size", async () => {
    const t = await seedFounder("ext-admin");
    await seedRequest(t, {
      externalId: "ext-admin",
      requestType: "export",
      snapshot: { email: "secret@test.com", projects: ["alpha", "beta"] },
    });

    const { rows } = (await t.query(api.admin.privacy.queue as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("snapshot");
    expect(rows[0].hasSnapshot).toBe(true);
    expect(rows[0].snapshotBytes).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain("secret@test.com");
  });

  it("sorts open requests first, oldest first, and flags SLA breaches", async () => {
    const t = await seedFounder("ext-admin");
    await seedRequest(t, { externalId: "ext-admin", requestType: "export", ageDays: 2 });
    await seedRequest(t, { externalId: "ext-admin", requestType: "delete_account", ageDays: 45 });
    await seedRequest(t, {
      externalId: "ext-admin",
      requestType: "export",
      status: "completed",
      ageDays: 60,
    });

    const { rows } = (await t.query(api.admin.privacy.queue as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(rows.map((r: any) => r.status)).toEqual([
      "pending_review",
      "pending_review",
      "completed",
    ]);
    expect(rows[0].ageDays).toBe(45);
    expect(rows[0].slaBreached).toBe(true);
    expect(rows[1].slaBreached).toBe(false);
  });
});

describe("admin.privacy.stats", () => {
  it("counts open requests by type and reports the oldest open age", async () => {
    const t = await seedFounder("ext-admin");
    await seedRequest(t, { externalId: "ext-admin", requestType: "export", ageDays: 5 });
    await seedRequest(t, { externalId: "ext-admin", requestType: "delete_account", ageDays: 40 });

    const stats = (await t.query(api.admin.privacy.stats as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(stats.open).toBe(2);
    expect(stats.openDeletions).toBe(1);
    expect(stats.openExports).toBe(1);
    expect(stats.breaching).toBe(1);
    expect(stats.oldestOpenDays).toBe(40);
    expect(stats.slaDays).toBe(30);
  });
});

describe("admin.privacy.resolve", () => {
  it("requires a non-empty reason", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedRequest(t, { externalId: "ext-admin", requestType: "export" });
    await expect(
      t.mutation(api.admin.privacy.resolve as any, {
        callerExternalId: "ext-admin",
        requestId: id,
        confirmation: "delivered",
        reason: "   ",
      }),
    ).rejects.toThrow(/reason required/);
  });

  it("completes a request and writes an audit row carrying the reason", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedRequest(t, { externalId: "ext-admin", requestType: "export", ageDays: 3 });

    const res = (await t.mutation(api.admin.privacy.resolve as any, {
      callerExternalId: "ext-admin",
      requestId: id,
      confirmation: "Export emailed to requester.",
      reason: "DSAR ticket 142 — identity verified",
    })) as any;

    expect(res.ok).toBe(true);
    expect(res.turnaroundDays).toBe(3);

    const { row, audit } = await t.run(async (ctx: any) => ({
      row: await ctx.db.get(id),
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));

    expect(row.status).toBe("completed");
    expect(row.confirmation).toBe("Export emailed to requester.");
    const entry = audit.find((a: any) => a.targetType === "privacyRequest");
    expect(entry.action).toBe("privacy.request.resolve.export");
    expect(entry.reason).toBe("DSAR ticket 142 — identity verified");
    expect(entry.before.status).toBe("pending_review");
    expect(entry.after.status).toBe("completed");
  });

  it("is idempotent — re-resolving writes no second audit row", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedRequest(t, { externalId: "ext-admin", requestType: "export" });
    const args = {
      callerExternalId: "ext-admin",
      requestId: id,
      confirmation: "done",
      reason: "first pass",
    };
    await t.mutation(api.admin.privacy.resolve as any, args);
    const again = (await t.mutation(api.admin.privacy.resolve as any, args)) as any;

    expect(again.alreadyCompleted).toBe(true);
    const audit = await t.run(async (ctx: any) =>
      ctx.db.query("adminAuditLog").collect(),
    );
    expect(audit.filter((a: any) => a.targetType === "privacyRequest")).toHaveLength(1);
  });

  it("requires founder for account deletion, not merely admin", async () => {
    const { base, asFounder } = await seedFounderWithBase("ext-founder");
    const asStaff = base.withIdentity({ subject: "ext-staff" });
    await asStaff.mutation(api.users.getOrCreate, {
      externalId: "ext-staff",
      email: "staff@test.com",
    });
    await asFounder.mutation(api.admin.auth.assignRole, {
      targetExternalId: "ext-staff",
      role: "admin",
    });

    const id = await seedRequest(asFounder, {
      externalId: "ext-founder",
      requestType: "delete_account",
    });

    await expect(
      asStaff.mutation(api.admin.privacy.resolve as any, {
        callerExternalId: "ext-staff",
        requestId: id,
        confirmation: "erased",
        reason: "ticket 9",
      }),
    ).rejects.toThrow(/founder role required/);

    const ok = (await asFounder.mutation(api.admin.privacy.resolve as any, {
      callerExternalId: "ext-founder",
      requestId: id,
      confirmation: "erased",
      reason: "ticket 9",
    })) as any;
    expect(ok.ok).toBe(true);
  });
});
