import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;
const MIN = 60_000;

describe("admin.opsQueue.summary", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.opsQueue.summary as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("reports every queue as zero on a clean database", async () => {
    const t = await seedFounder("ext-admin");
    const data = (await t.query(api.admin.opsQueue.summary as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(data.counts).toEqual({
      privacy: 0,
      privacyBreaching: 0,
      fraud: 0,
      stuckWebhooks: 0,
      failedDomains: 0,
      failedDeploys: 0,
      expiredCredentials: 0,
    });
    expect(data.atBound).toEqual([]);
  });

  it("counts each queue from its own table and separates breaching DSARs", async () => {
    const t = await seedFounder("ext-admin");
    const now = Date.now();

    await t.run(async (ctx: any) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_externalId", (q: any) => q.eq("externalId", "ext-admin"))
        .unique();

      // Two open DSARs, one of them past the 30-day statutory window.
      for (const ageDays of [2, 45]) {
        await ctx.db.insert("privacyRequests", {
          userId: user._id, externalId: "ext-admin", requestType: "export",
          status: "pending_review", requestedAt: now - ageDays * DAY,
          retentionNotice: "n/a",
        });
      }
      // A resolved one must not be counted.
      await ctx.db.insert("privacyRequests", {
        userId: user._id, externalId: "ext-admin", requestType: "export",
        status: "completed", requestedAt: now - 90 * DAY, completedAt: now,
        retentionNotice: "n/a",
      });

      await ctx.db.insert("fraudFlags", {
        userId: user._id, reason: "self-referral", status: "pending", flaggedAt: now,
      });
      await ctx.db.insert("fraudFlags", {
        userId: user._id, reason: "reward-velocity", status: "approved", flaggedAt: now,
      });

      // Stuck past the 5-minute claim window; the fresh one is still in flight.
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt-stuck", eventType: "invoice.paid",
        processedAt: now - 30 * MIN, status: "processing",
      });
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt-fresh", eventType: "invoice.paid",
        processedAt: now - MIN, status: "processing",
      });

      await ctx.db.insert("projectDomains", {
        projectId: "p1", userId: "ext-admin", hostname: "bad.com", type: "cname",
        deployTarget: "codebase", cnameStatus: "failed",
        createdAt: now, updatedAt: now,
      });

      await ctx.db.insert("deployments", {
        projectId: "p1", userId: "ext-admin", provider: "netlify",
        status: "error", deployId: "d-err", createdAt: now - MIN,
      });
      // Wedged: still "building" well past an hour.
      await ctx.db.insert("deployments", {
        projectId: "p1", userId: "ext-admin", provider: "netlify",
        status: "building", deployId: "d-wedged", createdAt: now - 5 * 60 * MIN,
      });
      // An old failure outside the 24h window must not count.
      await ctx.db.insert("deployments", {
        projectId: "p1", userId: "ext-admin", provider: "netlify",
        status: "error", deployId: "d-old", createdAt: now - 3 * DAY,
      });

      await ctx.db.insert("credentialVault", {
        userId: "ext-admin", integrationSlug: "stripe", credentialType: "api_key",
        ciphertext: "c", iv: "i", authTag: "t", keyVersion: 1, label: "expired",
        scope: "user", projectIds: [], expiresAt: now - DAY,
        lastRotatedAt: now, lastAccessedAt: now, accessCount: 0,
        createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("credentialVault", {
        userId: "ext-admin", integrationSlug: "neon", credentialType: "api_key",
        ciphertext: "c", iv: "i", authTag: "t", keyVersion: 1, label: "live",
        scope: "user", projectIds: [], expiresAt: now + 90 * DAY,
        lastRotatedAt: now, lastAccessedAt: now, accessCount: 0,
        createdAt: now, updatedAt: now,
      });
    });

    const data = (await t.query(api.admin.opsQueue.summary as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(data.counts.privacy).toBe(2);
    expect(data.counts.privacyBreaching).toBe(1);
    expect(data.counts.fraud).toBe(1);
    expect(data.counts.stuckWebhooks).toBe(1);
    expect(data.counts.failedDomains).toBe(1);
    expect(data.counts.failedDeploys).toBe(2);
    expect(data.counts.expiredCredentials).toBe(1);
    expect(data.slaDays).toBe(30);
  });

  it("treats a status-less webhook row as processed, not as a stuck claim", async () => {
    const t = await seedFounder("ext-admin");
    await t.run(async (ctx: any) =>
      ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt-legacy", eventType: "invoice.paid",
        processedAt: Date.now() - 999 * MIN,
      }),
    );
    const data = (await t.query(api.admin.opsQueue.summary as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(data.counts.stuckWebhooks).toBe(0);
  });

  it("returns counts only — no row detail and no PII", async () => {
    const t = await seedFounder("ext-admin");
    await t.run(async (ctx: any) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_externalId", (q: any) => q.eq("externalId", "ext-admin"))
        .unique();
      await ctx.db.insert("privacyRequests", {
        userId: user._id, externalId: "leaky@test.com", requestType: "delete_account",
        status: "pending_review", requestedAt: Date.now(),
        retentionNotice: "n/a", snapshot: { secret: "PII-CANARY" },
      });
    });

    const data = (await t.query(api.admin.opsQueue.summary as any, {
      callerExternalId: "ext-admin",
    })) as any;
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain("PII-CANARY");
    expect(serialized).not.toContain("leaky@test.com");
    expect(data.counts.privacy).toBe(1);
  });
});
