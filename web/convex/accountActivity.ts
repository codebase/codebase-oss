import { internalQuery } from "./_generated/server";
import { v } from "convex/values";

// User-facing account activity (user-settings-portal-025): one merged,
// reverse-chronological feed over the activity the platform already records
// — builds (usageLog), deploys (deployments), and API key lifecycle/usage
// (apiKeys). Reached only through the backend's session-authenticated
// /api/v1/account/activity route (the Convex deployment is loopback-only),
// which passes its own resolved identity as externalId.
export const forUser = internalQuery({
  args: {
    externalId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    const events: Array<{
      type: string;
      at: number;
      summary: string;
      detail?: string;
    }> = [];

    const builds = await ctx.db
      .query("usageLog")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .order("desc")
      .take(limit);
    for (const row of builds) {
      events.push({
        type: "build",
        at: row.timestamp,
        summary: `${row.buildType} build (${row.model})${row.buildOutcome ? ` — ${row.buildOutcome}` : ""}`,
        detail: row.scaffoldId ?? undefined,
      });
    }

    const deploys = await ctx.db
      .query("deployments")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .collect();
    deploys.sort((a, b) => b.createdAt - a.createdAt);
    for (const row of deploys.slice(0, limit)) {
      events.push({
        type: "deploy",
        at: row.createdAt,
        summary: `Deploy to ${row.provider} — ${row.status}`,
        detail: row.url ?? undefined,
      });
    }

    const keys = await ctx.db
      .query("apiKeys")
      .withIndex("by_user", (q) => q.eq("userId", args.externalId))
      .collect();
    for (const key of keys) {
      events.push({
        type: "apikey",
        at: key._creationTime,
        summary: `API key created — ${key.name}`,
      });
      if (typeof key.lastUsedAt === "number") {
        events.push({
          type: "apikey",
          at: key.lastUsedAt,
          summary: `API key used — ${key.name}`,
        });
      }
    }

    events.sort((a, b) => b.at - a.at);
    return { events: events.slice(0, limit) };
  },
});
