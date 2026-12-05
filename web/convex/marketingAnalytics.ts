import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { v } from "convex/values";
import { refill } from "./rateLimits";

const eventType = v.union(
  v.literal("page_view"),
  v.literal("cta_click"),
  v.literal("pricing_conversion"),
  v.literal("referral_visit"),
  v.literal("signup_attribution"),
);

// Control characters never belong in analytics labels; strip them so a
// caller cannot smuggle terminal escapes or newlines into admin views.
function clamp(value: string | undefined, max: number) {
  const trimmed = String(value || "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

// This mutation is public (the consent-gated browser recorder calls it
// directly), so nothing a caller sends may shape the data beyond the event
// fields: the timestamp is the server's, paths must look like site paths,
// referrers like hostnames, labels carry no control characters, and the whole
// table has a write ceiling.
const PATH_RE = /^\/\S*$/u;
const HOST_RE = /^[a-z0-9.-]{1,120}$/;

// Global token bucket shared by every anonymous caller. Sized well above
// real marketing traffic; it exists so a script cannot fill the table.
export const MARKETING_EVENT_BUCKET = {
  userId: "global:marketingAnalytics",
  scope: "marketingAnalytics.record",
  capacity: 600,
  refillPerWindow: 600,
  windowMs: 60_000,
};

async function takeGlobalToken(ctx: MutationCtx, now: number): Promise<boolean> {
  const b = MARKETING_EVENT_BUCKET;
  const existing = await ctx.db
    .query("rateLimits")
    .withIndex("by_user_scope", (q) => q.eq("userId", b.userId).eq("scope", b.scope))
    .unique();
  if (!existing) {
    await ctx.db.insert("rateLimits", {
      userId: b.userId,
      scope: b.scope,
      tokens: b.capacity - 1,
      updatedAt: now,
    });
    return true;
  }
  const available = refill(existing.tokens, b.capacity, b.refillPerWindow, b.windowMs, existing.updatedAt, now);
  if (available < 1) return false;
  await ctx.db.patch(existing._id, { tokens: available - 1, updatedAt: now });
  return true;
}

export const record = mutation({
  args: {
    eventType,
    path: v.string(),
    referrerHost: v.string(),
    target: v.optional(v.string()),
    ctaId: v.optional(v.string()),
    source: v.optional(v.string()),
    medium: v.optional(v.string()),
    campaign: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const path = clamp(args.path, 200) || "/";
    const referrerHost = (clamp(args.referrerHost, 120) || "direct").toLowerCase();
    if (!PATH_RE.test(path) || !HOST_RE.test(referrerHost)) {
      return { tracked: false };
    }

    const createdAt = Date.now();
    if (!(await takeGlobalToken(ctx, createdAt))) {
      return { tracked: false };
    }

    await ctx.db.insert("marketingAnalyticsEvents", {
      eventType: args.eventType,
      path,
      referrerHost,
      target: clamp(args.target, 200),
      ctaId: clamp(args.ctaId, 80),
      source: clamp(args.source, 80),
      medium: clamp(args.medium, 80),
      campaign: clamp(args.campaign, 120),
      day: new Date(createdAt).toISOString().slice(0, 10),
      createdAt,
    });
    return { tracked: true };
  },
});
