import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, seedFounderWithBase, testAs } from "./auth.helpers";

async function seedDomain(t: any, over: Record<string, unknown> = {}) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("projectDomains", {
      projectId: "proj-1",
      userId: "ext-admin",
      hostname: "example.com",
      type: "cname",
      deployTarget: "codebase",
      cnameStatus: "failed",
      cnameTarget: "cname.codebase.app",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...over,
    }),
  );
}

describe("admin.delivery guards", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.delivery.domains as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });
});

describe("admin.delivery.domains", () => {
  it("counts pending, failed and verified-without-TLS separately", async () => {
    const t = await seedFounder("ext-admin");
    await seedDomain(t, { hostname: "a.com", cnameStatus: "pending" });
    await seedDomain(t, { hostname: "b.com", cnameStatus: "failed" });
    await seedDomain(t, {
      hostname: "c.com", cnameStatus: "verified", tlsStatus: "pending",
    });
    await seedDomain(t, {
      hostname: "d.com", cnameStatus: "verified", tlsStatus: "provisioned",
    });

    const all = (await t.query(api.admin.delivery.domains as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(all.stats.pendingCname).toBe(1);
    expect(all.stats.failedCname).toBe(1);
    expect(all.stats.tlsNotProvisioned).toBe(1);
    expect(all.stats.custom).toBe(4);

    const failed = (await t.query(api.admin.delivery.domains as any, {
      callerExternalId: "ext-admin", status: "failed",
    })) as any;
    expect(failed.rows.map((r: any) => r.hostname)).toEqual(["b.com"]);
  });
});

describe("admin.delivery.requeueDomain", () => {
  it("puts a failed CNAME back into the pending set the cron reads", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedDomain(t);

    const res = (await t.mutation(api.admin.delivery.requeueDomain as any, {
      callerExternalId: "ext-admin", domainId: id, reason: "user confirms DNS is set now",
    })) as any;
    expect(res.changed).toBe(true);

    const { row, audit } = await t.run(async (ctx: any) => ({
      row: await ctx.db.get(id),
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));
    expect(row.cnameStatus).toBe("pending");
    const entry = audit.find((a: any) => a.action === "delivery.domain.requeue");
    expect(entry.before.cnameStatus).toBe("failed");
    expect(entry.targetId).toBe("example.com");
  });

  it("is a no-op when the domain is already pending", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedDomain(t, { cnameStatus: "pending" });
    const res = (await t.mutation(api.admin.delivery.requeueDomain as any, {
      callerExternalId: "ext-admin", domainId: id, reason: "retry",
    })) as any;
    expect(res.changed).toBe(false);
  });

  it("refuses auto/slug hostnames — they never go through DNS verification", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedDomain(t, { type: "auto", cnameStatus: undefined });
    await expect(
      t.mutation(api.admin.delivery.requeueDomain as any, {
        callerExternalId: "ext-admin", domainId: id, reason: "retry",
      }),
    ).rejects.toThrow(/only custom \(cname\) domains/);
  });
});

describe("admin.delivery.releaseHostname", () => {
  it("requires founder and reports the Cloudflare record it did not touch", async () => {
    const { base, asFounder } = await seedFounderWithBase("ext-founder");
    const asAdmin = base.withIdentity({ subject: "ext-admin" });
    await asAdmin.mutation(api.users.getOrCreate, {
      externalId: "ext-admin", email: "a@test.com",
    });
    await asFounder.mutation(api.admin.auth.assignRole, {
      targetExternalId: "ext-admin", role: "admin",
    });
    const id = await seedDomain(asFounder, {
      userId: "ext-founder", cloudflareDnsRecordId: "cf-rec-1",
    });

    await expect(
      asAdmin.mutation(api.admin.delivery.releaseHostname as any, {
        callerExternalId: "ext-admin", domainId: id, reason: "squatted",
      }),
    ).rejects.toThrow(/founder role required/);

    const res = (await asFounder.mutation(api.admin.delivery.releaseHostname as any, {
      callerExternalId: "ext-founder", domainId: id, reason: "squatted brand name",
    })) as any;
    expect(res.changed).toBe(true);
    expect(res.cloudflareRecordId).toBe("cf-rec-1");
    expect(await asFounder.run(async (ctx: any) => ctx.db.get(id))).toBeNull();

    const audit = await asFounder.run(async (ctx: any) =>
      ctx.db.query("adminAuditLog").collect(),
    );
    const entry = audit.find((a: any) => a.action === "delivery.domain.release");
    // The audit row is the only remaining record of what the hostname pointed at.
    expect(entry.before.projectId).toBe("proj-1");
    expect(entry.after).toBeNull();
  });
});
