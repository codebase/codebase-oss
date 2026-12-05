import { internalMutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireCallerExternalId } from "./authHelpers";

const deviceValidator = v.union(
  v.literal("desktop"),
  v.literal("tablet"),
  v.literal("mobile"),
  v.literal("unknown"),
);

function clamp(value: string, max: number) {
  return value.slice(0, max);
}

function top(values: Map<string, number>, limit = 5) {
  return [...values.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([value, count]) => ({ value, count }));
}

// Internal: the backend pageview collector is the only writer. As a public
// mutation anyone could inflate any published app's view counts and backdate
// events with a caller-chosen createdAt, bypassing the collector's rate limit.
export const recordPageView = internalMutation({
  args: {
    projectId: v.string(),
    path: v.string(),
    referrerHost: v.string(),
    deviceType: deviceValidator,
    browser: v.string(),
  },
  handler: async (ctx, args) => {
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project || !project.isPublished) return { tracked: false };

    const createdAt = Date.now();
    const day = new Date(createdAt).toISOString().slice(0, 10);

    await ctx.db.insert("publishedAnalyticsEvents", {
      projectId: project.projectId,
      userId: project.userId,
      path: clamp(args.path || "/", 200),
      referrerHost: clamp(args.referrerHost || "direct", 120),
      deviceType: args.deviceType,
      browser: clamp(args.browser || "unknown", 80),
      day,
      createdAt,
    });

    await ctx.db.patch(project._id, { viewCount: (project.viewCount ?? 0) + 1 });
    return { tracked: true };
  },
});

export const summaryForProject = query({
  args: {
    projectId: v.string(),
    // Ignored — the owner is the verified token subject. Kept so existing
    // callers type-check; passing someone else's id no longer grants access.
    userId: v.optional(v.string()),
    windowDays: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // Owner-scoped analytics: bind to the verified caller, never a supplied id
    // (C1-residual). The backend route calls this via convexQueryAs so its
    // admin-key request carries the authenticated user's identity too.
    const caller = await requireCallerExternalId(ctx);
    const project = await ctx.db
      .query("publishedProjects")
      .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
      .unique();

    if (!project || project.userId !== caller) return null;

    const windowDays = Math.max(1, Math.min(args.windowDays ?? 30, 90));
    const since = Date.now() - windowDays * 24 * 60 * 60 * 1000;
    const events = await ctx.db
      .query("publishedAnalyticsEvents")
      .withIndex("by_project_time", (q) => q.eq("projectId", args.projectId).gte("createdAt", since))
      .collect();

    const pages = new Map<string, number>();
    const referrers = new Map<string, number>();
    const devices = new Map<string, number>();
    const browsers = new Map<string, number>();

    for (const event of events) {
      pages.set(event.path, (pages.get(event.path) ?? 0) + 1);
      referrers.set(event.referrerHost, (referrers.get(event.referrerHost) ?? 0) + 1);
      devices.set(event.deviceType, (devices.get(event.deviceType) ?? 0) + 1);
      browsers.set(event.browser, (browsers.get(event.browser) ?? 0) + 1);
    }

    return {
      projectId: args.projectId,
      windowDays,
      totalViews: events.length,
      lifetimeViews: project.viewCount ?? 0,
      topPages: top(pages),
      referrers: top(referrers),
      devices: top(devices, 4),
      browsers: top(browsers),
      updatedAt: Date.now(),
    };
  },
});
