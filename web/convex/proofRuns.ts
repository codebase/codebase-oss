import { internalMutation, query } from "./_generated/server";
import { v } from "convex/values";

/**
 * Proof runs: the per-release probe results the public /proof page shows.
 *
 * The release chain runs the live probes (agent journey, publish, Base) and
 * posts their pass counts through the backend's admin-keyed route, which is
 * the only writer. Rows hold release facts only — no account, key or wallet
 * data — so `latest` can be a public query.
 */

export const probeRun = v.object({
  probe: v.string(),
  passed: v.number(),
  total: v.number(),
  durationMs: v.optional(v.number()),
  notes: v.optional(v.string()),
});

export const record = internalMutation({
  args: {
    releaseSha: v.string(),
    releaseName: v.string(),
    runs: v.array(probeRun),
  },
  handler: async (ctx, { releaseSha, releaseName, runs }) => {
    // A probe that ran nothing proves nothing, so it does not count as green.
    const ok = runs.length > 0 && runs.every((run) => run.total > 0 && run.passed === run.total);
    const recordedAt = Date.now();
    await ctx.db.insert("proofRuns", { releaseSha, releaseName, recordedAt, ok, runs });
    return { recordedAt, ok };
  },
});

export const latest = query({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("proofRuns")
      .withIndex("by_recordedAt")
      .order("desc")
      .first();
    if (!row) return null;
    return {
      releaseSha: row.releaseSha,
      releaseName: row.releaseName,
      recordedAt: row.recordedAt,
      ok: row.ok,
      runs: row.runs,
    };
  },
});
