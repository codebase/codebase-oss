import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, seedFounderWithBase, testAs } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;

async function seedCredential(t: any, over: Record<string, unknown> = {}) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("credentialVault", {
      userId: "ext-admin",
      integrationSlug: "stripe",
      credentialType: "api_key",
      ciphertext: "CIPHERTEXT-MUST-NEVER-LEAK",
      iv: "IV-MUST-NEVER-LEAK",
      authTag: "TAG-MUST-NEVER-LEAK",
      keyVersion: 1,
      label: "Stripe live key",
      scope: "user",
      projectIds: [],
      lastRotatedAt: Date.now(),
      lastAccessedAt: Date.now(),
      accessCount: 3,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...over,
    }),
  );
}

describe("admin.secrets guards", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    for (const fn of [
      api.admin.secrets.vault,
      api.admin.secrets.projectSecrets,
      api.admin.secrets.credentialAudit,
    ]) {
      await expect(t.query(fn as any, { callerExternalId: "ext-user" })).rejects.toThrow(
        /forbidden/,
      );
    }
  });
});

describe("admin.secrets.vault", () => {
  it("never returns ciphertext, IV or auth tag", async () => {
    const t = await seedFounder("ext-admin");
    await seedCredential(t);

    const data = (await t.query(api.admin.secrets.vault as any, {
      callerExternalId: "ext-admin",
    })) as any;

    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain("CIPHERTEXT-MUST-NEVER-LEAK");
    expect(serialized).not.toContain("IV-MUST-NEVER-LEAK");
    expect(serialized).not.toContain("TAG-MUST-NEVER-LEAK");
    expect(data.rows[0]).not.toHaveProperty("ciphertext");
    expect(data.rows[0]).not.toHaveProperty("iv");
    expect(data.rows[0]).not.toHaveProperty("authTag");
    expect(data.rows[0].label).toBe("Stripe live key");
  });

  it("counts expired, expiring and unrotated credentials separately", async () => {
    const t = await seedFounder("ext-admin");
    const now = Date.now();
    await seedCredential(t, { label: "expired", expiresAt: now - DAY });
    await seedCredential(t, { label: "expiring", expiresAt: now + 10 * DAY });
    await seedCredential(t, { label: "stale", lastRotatedAt: now - 200 * DAY });
    await seedCredential(t, { label: "healthy", expiresAt: now + 365 * DAY });

    const data = (await t.query(api.admin.secrets.vault as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(data.stats.total).toBe(4);
    expect(data.stats.expired).toBe(1);
    expect(data.stats.expiringSoon).toBe(1);
    expect(data.stats.staleRotation).toBe(1);
    expect(data.staleRotationDays).toBe(180);
  });
});

describe("admin.secrets.projectSecrets", () => {
  it("returns fingerprints but never the encrypted value", async () => {
    const t = await seedFounder("ext-admin");
    await t.run(async (ctx: any) => {
      await ctx.db.insert("projectSecrets", {
        projectId: "proj-1", userId: "ext-admin", keyName: "STRIPE_SECRET_KEY",
        valueCiphertext: "VALUE-CIPHERTEXT-LEAK-CANARY", valueIv: "iv", valueTag: "tag",
        valueFingerprint: "…abc123", scope: "production",
        createdAt: Date.now(), updatedAt: Date.now(),
      });
      await ctx.db.insert("projectSecrets", {
        projectId: "proj-1", userId: "ext-admin", keyName: "DEBUG_FLAG",
        valueCiphertext: "c2", valueIv: "iv", valueTag: "tag",
        valueFingerprint: "…def456", scope: "preview",
        createdAt: Date.now(), updatedAt: Date.now(),
      });
    });

    const data = (await t.query(api.admin.secrets.projectSecrets as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(JSON.stringify(data)).not.toContain("VALUE-CIPHERTEXT-LEAK-CANARY");
    expect(data.rows[0]).not.toHaveProperty("valueCiphertext");
    expect(data.projects).toHaveLength(1);
    expect(data.projects[0].count).toBe(2);
    // Only the production-scoped one counts toward blast radius.
    expect(data.projects[0].production).toBe(1);
  });
});

describe("admin.secrets.revokeCredential", () => {
  it("requires founder, not merely admin", async () => {
    const { base, asFounder } = await seedFounderWithBase("ext-founder");
    const asAdmin = base.withIdentity({ subject: "ext-admin" });
    await asAdmin.mutation(api.users.getOrCreate, {
      externalId: "ext-admin", email: "a@test.com",
    });
    await asFounder.mutation(api.admin.auth.assignRole, {
      targetExternalId: "ext-admin", role: "admin",
    });
    const id = await seedCredential(asFounder, { userId: "ext-founder" });

    await expect(
      asAdmin.mutation(api.admin.secrets.revokeCredential as any, {
        callerExternalId: "ext-admin", credentialId: id, reason: "leaked",
      }),
    ).rejects.toThrow(/founder role required/);
  });

  it("deletes the row and writes to both the credential log and the admin log", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedCredential(t);

    const res = (await t.mutation(api.admin.secrets.revokeCredential as any, {
      callerExternalId: "ext-admin", credentialId: id, reason: "key posted in a support ticket",
    })) as any;
    expect(res.changed).toBe(true);
    expect(await t.run(async (ctx: any) => ctx.db.get(id))).toBeNull();

    const { credLog, adminLog } = await t.run(async (ctx: any) => ({
      credLog: await ctx.db.query("credentialAuditLog").collect(),
      adminLog: await ctx.db.query("adminAuditLog").collect(),
    }));

    expect(credLog).toHaveLength(1);
    expect(credLog[0].action).toBe("revoked");
    expect(credLog[0].metadata.reason).toContain("key posted in a support ticket");

    const entry = adminLog.find((a: any) => a.action === "secrets.credential.revoke");
    // The audit row carries metadata only — never the destroyed ciphertext.
    expect(JSON.stringify(entry)).not.toContain("CIPHERTEXT-MUST-NEVER-LEAK");
    expect(entry.before.integrationSlug).toBe("stripe");
    expect(entry.after).toBeNull();
  });

  it("rejects a blank reason and is a no-op on a missing credential", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedCredential(t);
    await expect(
      t.mutation(api.admin.secrets.revokeCredential as any, {
        callerExternalId: "ext-admin", credentialId: id, reason: "   ",
      }),
    ).rejects.toThrow(/reason required/);

    await t.mutation(api.admin.secrets.revokeCredential as any, {
      callerExternalId: "ext-admin", credentialId: id, reason: "first",
    });
    const again = (await t.mutation(api.admin.secrets.revokeCredential as any, {
      callerExternalId: "ext-admin", credentialId: id, reason: "second",
    })) as any;
    expect(again.changed).toBe(false);
  });
});
