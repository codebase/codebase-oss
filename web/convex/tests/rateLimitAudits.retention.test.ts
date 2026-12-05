import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;

describe("rate-limit audit retention", () => {
  it("prunes denial audits past the retention window and keeps recent ones", async () => {
    const t = testAs("acct-r");
    await t.run(async (ctx) => {
      await ctx.db.insert("rateLimitAudits", { userId: "u:acct-r", scope: "s", deniedAt: Date.now() - 40 * DAY, remaining: 0 });
      await ctx.db.insert("rateLimitAudits", { userId: "u:acct-r", scope: "s", deniedAt: Date.now() - DAY, remaining: 0 });
    });
    const res = await t.mutation(internal.rateLimits.pruneAudits, {});
    expect(res.deleted).toBe(1);
    const left = await t.run(async (ctx) => ctx.db.query("rateLimitAudits").collect());
    expect(left).toHaveLength(1);
  });

  it("usageSummary counts only this account's denials inside the window", async () => {
    const t = testAs("acct-w");
    await t.mutation(api.users.getOrCreate, { externalId: "acct-w", name: "W" });
    await t.run(async (ctx) => {
      await ctx.db.insert("rateLimitAudits", { userId: "u:acct-w", scope: "a", deniedAt: Date.now() - 1000, remaining: 0 });
      await ctx.db.insert("rateLimitAudits", { userId: "u:acct-w", scope: "a", deniedAt: Date.now() - 3 * DAY, remaining: 0 });
      await ctx.db.insert("rateLimitAudits", { userId: "u:other", scope: "a", deniedAt: Date.now() - 1000, remaining: 0 });
      await ctx.db.insert("rateLimits", { userId: "u:other", scope: "b", tokens: 1, updatedAt: Date.now() } as any);
    });
    const s = await t.query(api.rateLimits.usageSummary, { userId: "acct-w", windowMs: DAY });
    expect(s.summary.deniedCount).toBe(1);
    expect(s.scopes.map((x: any) => x.scope)).toEqual(["a"]);
  });
});
