/**
 * Measured credits per successful build, per billed model.
 *
 * Public on purpose: it feeds the /models and /pricing pages, so the
 * numbers visitors read are computed from the billing ledger rather than
 * typed into copy. It returns only model ids and aggregate credit figures;
 * no user, session, or token data leaves the function.
 */
import { query } from "./_generated/server";
import { v } from "convex/values";

const DEFAULT_WINDOW_DAYS = 90;
const MAX_WINDOW_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
// Bounded read: the newest rows in the window, via the by_timestamp index.
// Build rows carry phase timelines, so the cap keeps the query well under
// the per-call read limit; `truncated` says when the window had more.
const MAX_ROWS = 5000;

// Build settlements write these; inference and image rows use other types.
const BUILD_TYPES = new Set(["initial", "follow_up"]);
const SUCCESS_OUTCOMES = new Set(["success", "success_with_notes"]);

/** Linear-interpolated percentiles (numpy's default), rounded to whole credits. */
export function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => {
    const position = q * (sorted.length - 1);
    const lower = Math.floor(position);
    const upper = Math.min(lower + 1, sorted.length - 1);
    const low = sorted[lower] ?? 0;
    const high = sorted[upper] ?? low;
    return Math.round(low + (high - low) * (position - lower));
  };
  return { p25: at(0.25), median: at(0.5), p75: at(0.75), p90: at(0.9), max: sorted[sorted.length - 1] ?? 0 };
}

export const perModel = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const requested = Number.isFinite(args.days) ? Math.floor(args.days as number) : DEFAULT_WINDOW_DAYS;
    const windowDays = Math.min(MAX_WINDOW_DAYS, Math.max(1, requested));
    const now = Date.now();
    const since = now - windowDays * DAY_MS;

    const rows = await ctx.db
      .query("usageLog")
      .withIndex("by_timestamp", (q) => q.gte("timestamp", since))
      .order("desc")
      .take(MAX_ROWS);

    const byModel = new Map<string, { credits: number[]; firstSeen: number; lastSeen: number }>();
    for (const row of rows) {
      if (!BUILD_TYPES.has(row.buildType)) continue;
      if (!row.buildOutcome || !SUCCESS_OUTCOMES.has(row.buildOutcome)) continue;
      if (!(row.creditsCharged > 0)) continue;
      const entry = byModel.get(row.model) ?? { credits: [], firstSeen: row.timestamp, lastSeen: row.timestamp };
      entry.credits.push(row.creditsCharged);
      entry.firstSeen = Math.min(entry.firstSeen, row.timestamp);
      entry.lastSeen = Math.max(entry.lastSeen, row.timestamp);
      byModel.set(row.model, entry);
    }

    const models = [...byModel.entries()]
      .map(([model, entry]) => ({
        model,
        builds: entry.credits.length,
        ...percentiles(entry.credits),
        firstSeen: entry.firstSeen,
        lastSeen: entry.lastSeen,
      }))
      .sort((a, b) => b.builds - a.builds || a.model.localeCompare(b.model));

    return {
      windowDays,
      since,
      generatedAt: now,
      rowsScanned: rows.length,
      truncated: rows.length >= MAX_ROWS,
      models,
    };
  },
});
