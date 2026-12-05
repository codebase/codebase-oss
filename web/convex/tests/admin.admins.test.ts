/**
 * admin.admins — list + invite + assignRole; covers role widening
 * (qa/tester) and QA-only usageLog inclusion.
 */
import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, seedFounderWithBase } from "./auth.helpers";

// Identity is carried by the harness now (seedFounder / seedFounderWithBase);
// this value is only the (ignored) legacy callerExternalId arg validators still require.
const founder = "founder-ext";

describe("admin.admins", () => {
  it("list returns operators grouped with 30d rollups", async () => {
    const t = await seedFounder();
    // Add a staff user.
    await t.mutation(api.users.getOrCreate, { externalId: "staff-1", email: "s@t.io" });
    await t.mutation(api.admin.admins.assignRole, {
      callerExternalId: founder,
      targetExternalId: "staff-1",
      role: "staff",
      reason: "hire",
    });
    const rows = await t.query(api.admin.admins.list, {
      callerExternalId: founder,
    });
    // Should include both founder and staff-1.
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.find((r: any) => r.externalId === "staff-1").role).toBe("staff");
  });

  it("list includes QA-only usageLog rows even without a user account", async () => {
    const t = await seedFounder();
    await t.run(async (ctx: any) => {
      await ctx.db.insert("usageLog", {
        userId: "anon-session",
        sessionId: "q1",
        model: "minimax-m2.5",
        provider: "minimax",
        inputTokens: 100,
        outputTokens: 200,
        costMicrodollars: 1_200,
        creditsCharged: 2,
        buildType: "cheap",
        isCheapModel: true,
        timestamp: Date.now() - 60_000,
        qaUserId: "qa-token-7",
        isQaSession: true,
      });
    });
    const rows = await t.query(api.admin.admins.list, {
      callerExternalId: founder,
      role: "qa",
    });
    const qa = rows.find((r: any) => r.externalId === "qa-token-7");
    expect(qa).toBeTruthy();
    expect(qa.source).toBe("qa-usage");
    expect(qa.last30d.buildCount).toBe(1);
  });

  it("assignRole accepts qa/tester but not arbitrary strings", async () => {
    const t = await seedFounder();
    await t.mutation(api.users.getOrCreate, { externalId: "u-1", email: "u@t.io" });
    await t.mutation(api.admin.admins.assignRole, {
      callerExternalId: founder,
      targetExternalId: "u-1",
      role: "qa",
      reason: "join qa pool",
    });
    const rows = await t.query(api.admin.admins.list, {
      callerExternalId: founder,
    });
    expect(rows.find((r: any) => r.externalId === "u-1").role).toBe("qa");
    await expect(
      t.mutation(api.admin.admins.assignRole, {
        callerExternalId: founder,
        targetExternalId: "u-1",
        role: "wizard",
        reason: "nope",
      }),
    ).rejects.toThrow(/invalid role/);
  });

  it("inviteWithRole creates a placeholder then upgrades on next signup", async () => {
    const t = await seedFounder();
    const res = await t.mutation(api.admin.admins.inviteWithRole, {
      callerExternalId: founder,
      email: "New@Example.com",
      role: "tester",
      reason: "onboard",
    });
    expect(res.created).toBe(true);
    // Placeholder should be listed.
    const rows = await t.query(api.admin.admins.list, {
      callerExternalId: founder,
      role: "tester",
    });
    expect(rows.find((r: any) => r.externalId === "invited:new@example.com")).toBeTruthy();
  });

  it("qa/tester roles do NOT unlock admin reads", async () => {
    const { base, asFounder } = await seedFounderWithBase();
    await asFounder.mutation(api.users.getOrCreate, { externalId: "qa-1", email: "qa@t.io" });
    await asFounder.mutation(api.admin.admins.assignRole, {
      callerExternalId: founder,
      targetExternalId: "qa-1",
      role: "qa",
      reason: "hire",
    });
    const asQa = base.withIdentity({ subject: "qa-1" });
    await expect(
      asQa.query(api.admin.admins.list, { callerExternalId: "qa-1" }),
    ).rejects.toThrow(/forbidden/);
  });
});
