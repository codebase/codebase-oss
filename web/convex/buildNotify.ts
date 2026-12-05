/**
 * Build-complete notifications — opt-in preference storage.
 *
 * Internal functions (called by the backend via convexClient, never the
 * browser directly — the browser goes through authed Express routes). The
 * pref is tri-state on userPreferences.notifyBuildComplete:
 *   undefined = never asked (show the one-time build-start prompt)
 *   true      = email me when the build finishes
 *   false     = "don't ask again / off"
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

async function getOrCreateUser(ctx: any, externalId: string, email?: string) {
  const id = externalId.trim();
  const user = await ctx.db
    .query("users")
    .withIndex("by_externalId", (q: any) => q.eq("externalId", id))
    .unique();
  if (user) {
    if (email && !user.email) {
      await ctx.db.patch(user._id, { email: email.toLowerCase(), updatedAt: Date.now() });
    }
    return user;
  }
  const now = Date.now();
  const _id = await ctx.db.insert("users", {
    externalId: id,
    email: email ? email.toLowerCase() : undefined,
    walletAddress: id.startsWith("0x") ? id : undefined,
    createdAt: now,
    updatedAt: now,
  });
  return await ctx.db.get(_id);
}

/** Set the build-complete notification preference (true = on, false = off). */
export const setPref = internalMutation({
  args: { externalId: v.string(), enabled: v.boolean(), email: v.optional(v.string()) },
  handler: async (ctx, { externalId, enabled, email }) => {
    const user = await getOrCreateUser(ctx, externalId, email);
    const prefs = await ctx.db
      .query("userPreferences")
      .withIndex("by_userId", (q: any) => q.eq("userId", user._id))
      .unique();
    if (prefs) {
      await ctx.db.patch(prefs._id, { notifyBuildComplete: enabled, updatedAt: Date.now() });
    } else {
      await ctx.db.insert("userPreferences", {
        userId: user._id,
        theme: "dark",
        language: "en",
        chatPosition: "left",
        rtl: false,
        sidebarCollapsed: false,
        notifyBuildComplete: enabled,
        updatedAt: Date.now(),
      });
    }
    return { ok: true };
  },
});

/** Everything the backend needs to notify a user when their build finishes. */
export const getNotifyTargets = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const id = userId.trim();
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q: any) => q.eq("externalId", id))
      .unique();
    let notifyBuildComplete: boolean | undefined;
    let email: string | undefined;
    if (user) {
      email = user.email ?? undefined;
      const prefs = await ctx.db
        .query("userPreferences")
        .withIndex("by_userId", (q: any) => q.eq("userId", user._id))
        .unique();
      notifyBuildComplete = prefs?.notifyBuildComplete;
    }
    return { notifyBuildComplete, email };
  },
});
