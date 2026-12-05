import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, seedFounderWithBase, testAs } from "./auth.helpers";

const MIN = 60_000;

async function seedCredits(t: any, userId: string, remaining: number) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("userCredits", {
      userId,
      planId: "starter",
      creditsRemaining: remaining,
      periodStart: Date.now(),
      periodEnd: Date.now() + 30 * 24 * 60 * MIN,
      updatedAt: Date.now(),
    }),
  );
}

async function seedTopup(t: any, over: Record<string, unknown> = {}) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("creditTopups", {
      userId: "ext-admin",
      sessionId: "cs_test_1",
      packId: "pack_10k",
      credits: 10_000,
      grantedAt: Date.now(),
      ...over,
    }),
  );
}

describe("admin.billing guards", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.billing.webhookHealth as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.query(api.admin.billing.topups as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });
});

describe("admin.billing.webhookHealth", () => {
  it("counts only claims older than the stale window as stuck", async () => {
    const t = await seedFounder("ext-admin");
    const now = Date.now();
    await t.run(async (ctx: any) => {
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_fresh", eventType: "invoice.paid",
        processedAt: now - MIN, status: "processing",
      });
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_stuck", eventType: "checkout.session.completed",
        processedAt: now - 45 * MIN, status: "processing",
      });
      await ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_done", eventType: "invoice.paid",
        processedAt: now - 90 * MIN, status: "processed",
      });
    });

    const health = (await t.query(api.admin.billing.webhookHealth as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(health.processing).toBe(2);
    expect(health.stuck.map((s: any) => s.eventId)).toEqual(["evt_stuck"]);
    expect(health.byType[0].eventType).toBe("invoice.paid");
  });

  it("treats a status-less legacy row as processed, not as an in-flight claim", async () => {
    const t = await seedFounder("ext-admin");
    await t.run(async (ctx: any) =>
      ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_legacy", eventType: "invoice.paid",
        processedAt: Date.now() - 999 * MIN,
      }),
    );
    const health = (await t.query(api.admin.billing.webhookHealth as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(health.processing).toBe(0);
    expect(health.stuck).toHaveLength(0);
  });

  it("refuses to release a processed marker — that would reopen the double-grant race", async () => {
    const t = await seedFounder("ext-admin");
    const id = await t.run(async (ctx: any) =>
      ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_done", eventType: "invoice.paid",
        processedAt: Date.now(), status: "processed",
      }),
    );

    const res = (await t.mutation(api.admin.billing.releaseStuckEvent as any, {
      callerExternalId: "ext-admin", eventDocId: id, reason: "retry",
    })) as any;
    expect(res.released).toBe(false);
    expect(res.reasonCode).toBe("already-processed");
    expect(await t.run(async (ctx: any) => ctx.db.get(id))).not.toBeNull();
  });

  it("releases a stuck claim and audits it", async () => {
    const t = await seedFounder("ext-admin");
    const id = await t.run(async (ctx: any) =>
      ctx.db.insert("stripeWebhookEvents", {
        eventId: "evt_stuck", eventType: "checkout.session.completed",
        processedAt: Date.now() - 60 * MIN, status: "processing",
      }),
    );

    const res = (await t.mutation(api.admin.billing.releaseStuckEvent as any, {
      callerExternalId: "ext-admin", eventDocId: id, reason: "worker OOMed mid-dispatch",
    })) as any;
    expect(res.released).toBe(true);
    expect(await t.run(async (ctx: any) => ctx.db.get(id))).toBeNull();

    const audit = await t.run(async (ctx: any) => ctx.db.query("adminAuditLog").collect());
    const entry = audit.find((a: any) => a.action === "billing.webhook.release");
    expect(entry.targetId).toBe("evt_stuck");
    expect(entry.reason).toBe("worker OOMed mid-dispatch");
  });
});

describe("admin.billing.reverseTopup", () => {
  it("requires founder, not merely admin", async () => {
    const { base, asFounder } = await seedFounderWithBase("ext-founder");
    const asAdmin = base.withIdentity({ subject: "ext-admin" });
    await asAdmin.mutation(api.users.getOrCreate, {
      externalId: "ext-admin", email: "a@test.com",
    });
    await asFounder.mutation(api.admin.auth.assignRole, {
      targetExternalId: "ext-admin", role: "admin",
    });
    await seedCredits(asFounder, "ext-founder", 20_000);
    const id = await seedTopup(asFounder, { userId: "ext-founder" });

    await expect(
      asAdmin.mutation(api.admin.billing.reverseTopup as any, {
        callerExternalId: "ext-admin", topupId: id, reason: "chargeback",
      }),
    ).rejects.toThrow(/founder role required/);
  });

  it("debits the balance, marks refunded, and is idempotent", async () => {
    const t = await seedFounder("ext-admin");
    const creditsId = await seedCredits(t, "ext-admin", 25_000);
    const id = await seedTopup(t);
    const args = { callerExternalId: "ext-admin", topupId: id, reason: "chargeback filed" };

    const first = (await t.mutation(api.admin.billing.reverseTopup as any, args)) as any;
    expect(first.changed).toBe(true);
    expect(first.newBalance).toBe(15_000);

    const second = (await t.mutation(api.admin.billing.reverseTopup as any, args)) as any;
    expect(second.changed).toBe(false);

    const { credits, audit } = await t.run(async (ctx: any) => ({
      credits: await ctx.db.get(creditsId),
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));
    expect(credits.creditsRemaining).toBe(15_000);
    expect(audit.filter((a: any) => a.action === "billing.topup.reverse")).toHaveLength(1);
  });

  it("refuses rather than driving the balance negative when the credits are spent", async () => {
    const t = await seedFounder("ext-admin");
    const creditsId = await seedCredits(t, "ext-admin", 500);
    const id = await seedTopup(t);

    await expect(
      t.mutation(api.admin.billing.reverseTopup as any, {
        callerExternalId: "ext-admin", topupId: id, reason: "chargeback",
      }),
    ).rejects.toThrow(/already been spent/);

    const credits = await t.run(async (ctx: any) => ctx.db.get(creditsId));
    expect(credits.creditsRemaining).toBe(500);
  });

  it("rejects a blank reason", async () => {
    const t = await seedFounder("ext-admin");
    await seedCredits(t, "ext-admin", 25_000);
    const id = await seedTopup(t);
    await expect(
      t.mutation(api.admin.billing.reverseTopup as any, {
        callerExternalId: "ext-admin", topupId: id, reason: "  ",
      }),
    ).rejects.toThrow(/reason required/);
  });
});

describe("admin.billing.topups", () => {
  it("filters by refund state and totals the last 30 days", async () => {
    const t = await seedFounder("ext-admin");
    await seedTopup(t, { sessionId: "cs_1" });
    await seedTopup(t, { sessionId: "cs_2", credits: 5_000, refundedAt: Date.now() });

    const all = (await t.query(api.admin.billing.topups as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(all.rows).toHaveLength(2);
    expect(all.totals.credits30d).toBe(10_000);
    expect(all.totals.refundedCredits30d).toBe(5_000);

    const granted = (await t.query(api.admin.billing.topups as any, {
      callerExternalId: "ext-admin", filter: "granted",
    })) as any;
    expect(granted.rows.map((r: any) => r.sessionId)).toEqual(["cs_1"]);
  });
});
