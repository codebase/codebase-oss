import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api } from "../_generated/api";
import { asUser } from "./helpers/identity";
import { modules } from "./test.setup";

const DAY = 24 * 60 * 60 * 1000;
const ROW = {
  userId: "u1", sessionId: "s", model: "m", provider: "p",
  inputTokens: 10, outputTokens: 5, costMicrodollars: 100, creditsCharged: 1,
  buildType: "initial", isCheapModel: true, buildOutcome: "success",
};

async function seed(t: any, ages: number[]) {
  await t.run(async (ctx: any) => {
    for (const age of ages) await ctx.db.insert("usageLog", { ...ROW, timestamp: Date.now() - age });
  });
}

describe("usage dashboard reads are bounded to a window", () => {
  const ct = () => convexTest({ schema, modules } as any);

  it("dailyUsage reads only the requested window, capped at 90 days", async () => {
    const t = ct();
    await seed(t, [DAY, 10 * DAY, 100 * DAY]);
    expect((await asUser(t, "u1").query(api.usageLog.dailyUsage, { windowDays: 7 })).totalBuilds).toBe(1);
    expect((await asUser(t, "u1").query(api.usageLog.dailyUsage, { windowDays: 10_000 })).totalBuilds).toBe(2);
  });

  it("monthlyInvoices and getUserStats cover the last 12 months", async () => {
    const t = ct();
    await seed(t, [DAY, 200 * DAY, 400 * DAY]);
    const stats = await asUser(t, "u1").query(api.usageLog.getUserStats, {});
    expect(stats.buildCount).toBe(2);
    const invoices = await asUser(t, "u1").query(api.usageLog.monthlyInvoices, {});
    expect(invoices.reduce((n: number, i: any) => n + i.builds, 0)).toBe(2);
  });
});
