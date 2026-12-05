import { describe, expect, it } from "vitest";
import { api } from "../_generated/api";
import { testAnon } from "./auth.helpers";
import { percentiles } from "../modelUsageStats";

const DAY = 24 * 60 * 60 * 1000;

type Row = Partial<{
  model: string; creditsCharged: number; buildOutcome: string; buildType: string;
  timestamp: number; userId: string;
}>;

async function seed(rows: Row[]) {
  const t = testAnon();
  const now = Date.now();
  await t.run(async (ctx) => {
    for (const [index, row] of rows.entries()) {
      await ctx.db.insert("usageLog", {
        userId: row.userId ?? `user-${index}`, sessionId: `s-${index}`, provider: "test",
        model: row.model ?? "d4f", inputTokens: 1000, outputTokens: 100, costMicrodollars: 1,
        creditsCharged: row.creditsCharged ?? 10, buildType: row.buildType ?? "initial",
        isCheapModel: true, timestamp: row.timestamp ?? now - DAY,
        ...(row.buildOutcome === undefined ? { buildOutcome: "success" } : row.buildOutcome === "" ? {} : { buildOutcome: row.buildOutcome }),
      });
    }
  });
  return t;
}

describe("percentiles", () => {
  it("interpolates between ranks and rounds to whole credits", () => {
    expect(percentiles([1, 2, 3, 4])).toEqual({ p25: 2, median: 3, p75: 3, p90: 4, max: 4 });
    expect(percentiles([15])).toEqual({ p25: 15, median: 15, p75: 15, p90: 15, max: 15 });
    expect(percentiles([40, 10, 30, 20, 50])).toEqual({ p25: 20, median: 30, p75: 40, p90: 46, max: 50 });
  });
});

describe("modelUsageStats.perModel", () => {
  it("aggregates charged, successful builds per billed model with no user data", async () => {
    const t = await seed([
      { model: "d4f", creditsCharged: 3 }, { model: "d4f", creditsCharged: 15 }, { model: "d4f", creditsCharged: 43 },
      { model: "d4f", creditsCharged: 100, buildOutcome: "success_with_notes", buildType: "follow_up" },
      { model: "deepseek-v4-pro", creditsCharged: 50 },
    ]);
    const result = await t.query(api.modelUsageStats.perModel, {});
    expect(result.windowDays).toBe(90);
    expect(result.truncated).toBe(false);
    expect(result.models.map((m) => m.model)).toEqual(["d4f", "deepseek-v4-pro"]);
    const auto = result.models[0];
    expect(auto).toMatchObject({ builds: 4, p25: 12, median: 29, p75: 57, p90: 83, max: 100 });
    expect(auto.firstSeen).toBeLessThanOrEqual(auto.lastSeen);
    for (const key of Object.keys(auto)) expect(["userId", "sessionId"]).not.toContain(key);
    expect(JSON.stringify(result)).not.toMatch(/user-\d|s-\d/);
  });

  it("ignores failed, waived, non-build, and out-of-window rows", async () => {
    const t = await seed([
      { model: "d4f", creditsCharged: 20 },
      { model: "d4f", creditsCharged: 999, buildOutcome: "qa_failed" },
      { model: "d4f", creditsCharged: 0 },
      { model: "d4f", creditsCharged: 999, buildOutcome: "" },
      { model: "d4f", creditsCharged: 999, buildType: "cli-inference" },
      { model: "d4f", creditsCharged: 999, buildType: "image-generation" },
      { model: "d4f", creditsCharged: 999, timestamp: Date.now() - 91 * DAY },
      { model: "kimi-k3", creditsCharged: 999, buildOutcome: "aborted" },
    ]);
    const result = await t.query(api.modelUsageStats.perModel, {});
    expect(result.models).toEqual([expect.objectContaining({ model: "d4f", builds: 1, median: 20, max: 20 })]);
  });

  it("clamps the window to 1..365 days", async () => {
    const t = await seed([
      { model: "d4f", creditsCharged: 5, timestamp: Date.now() - 200 * DAY },
      { model: "d4f", creditsCharged: 7, timestamp: Date.now() - 400 * DAY },
    ]);
    expect((await t.query(api.modelUsageStats.perModel, { days: 1000 })).windowDays).toBe(365);
    expect((await t.query(api.modelUsageStats.perModel, { days: 365 })).models[0]?.builds).toBe(1);
    expect((await t.query(api.modelUsageStats.perModel, { days: 0 })).windowDays).toBe(1);
    expect((await t.query(api.modelUsageStats.perModel, { days: 30 })).models).toEqual([]);
  });
});
