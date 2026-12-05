import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import { MARKETING_EVENT_BUCKET } from "../marketingAnalytics";
import { testAnon } from "./auth.helpers";

const EVENT = {
  eventType: "cta_click" as const,
  path: "/pricing?utm_source=hn",
  referrerHost: "news.ycombinator.com",
  target: "/sign-up",
  ctaId: "hero-signup",
  source: "hn",
  medium: "social",
  campaign: "launch",
};

describe("marketingAnalytics", () => {
  it("records consent-gated public website launch events without visitor IDs", async () => {
    const t = testAnon();
    const result = await t.mutation(api.marketingAnalytics.record, EVENT);

    expect(result.tracked).toBe(true);
  });

  it("stamps events with server time and refuses a caller-chosen createdAt", async () => {
    const t = testAnon();
    await expect(
      t.mutation(api.marketingAnalytics.record, { ...EVENT, createdAt: 1 } as never),
    ).rejects.toThrow();

    const before = Date.now();
    await t.mutation(api.marketingAnalytics.record, EVENT);
    const rows = await t.run((ctx) => ctx.db.query("marketingAnalyticsEvents").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].createdAt).toBeGreaterThanOrEqual(before);
    expect(rows[0].day).toBe(new Date(rows[0].createdAt).toISOString().slice(0, 10));
  });

  it("drops events whose path or referrer is not shaped like the site", async () => {
    const t = testAnon();
    for (const bad of [
      { path: "javascript:alert(1)" },
      { path: "/ok", referrerHost: "evil host/with spaces" },
      { path: "/has space" },
    ]) {
      const result = await t.mutation(api.marketingAnalytics.record, { ...EVENT, ...bad });
      expect(result.tracked, JSON.stringify(bad)).toBe(false);
    }
    const rows = await t.run((ctx) => ctx.db.query("marketingAnalyticsEvents").collect());
    expect(rows).toHaveLength(0);
  });

  it("strips control characters from labels", async () => {
    const t = testAnon();
    await t.mutation(api.marketingAnalytics.record, { ...EVENT, ctaId: "hero\u001b[31m\nsignup" });
    const [row] = await t.run((ctx) => ctx.db.query("marketingAnalyticsEvents").collect());
    expect(row.ctaId).toBe("hero[31msignup");
  });

  it("stops writing once the global bucket is empty", async () => {
    const t = testAnon();
    await t.run(async (ctx) => {
      await ctx.db.insert("rateLimits", {
        userId: MARKETING_EVENT_BUCKET.userId,
        scope: MARKETING_EVENT_BUCKET.scope,
        tokens: 0,
        updatedAt: Date.now(),
      });
    });
    const result = await t.mutation(api.marketingAnalytics.record, EVENT);
    expect(result.tracked).toBe(false);
    const rows = await t.run((ctx) => ctx.db.query("marketingAnalyticsEvents").collect());
    expect(rows).toHaveLength(0);
  });
});
