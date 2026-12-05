import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { requireAdmin, requireFounderActor } from "./auth";
import { writeAudit } from "./audit";
import { requireCallerExternalId } from "../authHelpers";
import { DEFAULT_INVITES_PER_USER } from "../invites";
import { bumpWaitlistCounts } from "../waitlist";

const SETTINGS_KEY = "main" as const;

// ─── Admin queries ──────────────────────────────────────────────────

export const getSettings = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const row = await ctx.db
      .query("platformSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .unique();
    return {
      launchMode: row?.launchMode ?? "open",
      invitesPerUser: row?.invitesPerUser ?? DEFAULT_INVITES_PER_USER,
      updatedAt: row?.updatedAt ?? null,
      updatedBy: row?.updatedBy ?? null,
    };
  },
});

export const listCodes = query({
  args: {
    callerExternalId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const codes = await ctx.db.query("inviteCodes").order("desc").take(args.limit ?? 200);
    const userIds = new Set<string>();
    for (const c of codes) {
      userIds.add(c.createdBy as string);
      if (c.usedBy) userIds.add(c.usedBy as string);
    }
    const userMap = new Map<string, { name?: string; email?: string }>();
    for (const id of userIds) {
      const u = await ctx.db.get(id as Id<"users">);
      if (u) userMap.set(id, { name: u.name, email: u.email });
    }
    return codes.map((c) => ({
      id: c._id,
      code: c.code,
      createdBy: userMap.get(c.createdBy as string) ?? { name: "unknown" },
      usedBy: c.usedBy ? (userMap.get(c.usedBy as string) ?? { name: "unknown" }) : null,
      usedAt: c.usedAt ?? null,
      createdAt: c.createdAt,
    }));
  },
});

export const stats = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const all = await ctx.db.query("inviteCodes").collect();
    const total = all.length;
    const used = all.filter((c) => c.usedBy).length;
    const available = total - used;
    return { total, used, available };
  },
});

// ─── Waitlist ───────────────────────────────────────────────────────
// The waitlist is the queue that feeds the invite chain this module already
// owns, so it lives here rather than behind its own route — three columns
// and a status enum do not earn a nav entry.

const WAITLIST_CODE_LENGTH = 8;
const WAITLIST_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** Same shape and rejection-sampling as convex/invites.ts generateCode. */
function generateInviteCode(): string {
  let code = "";
  const maxUnbiasedByte = 256 - (256 % WAITLIST_CODE_ALPHABET.length);
  while (code.length < WAITLIST_CODE_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(WAITLIST_CODE_LENGTH * 2));
    for (const byte of bytes) {
      if (byte >= maxUnbiasedByte) continue;
      code += WAITLIST_CODE_ALPHABET[byte % WAITLIST_CODE_ALPHABET.length];
      if (code.length === WAITLIST_CODE_LENGTH) break;
    }
  }
  return code;
}

export const waitlist = query({
  args: {
    callerExternalId: v.optional(v.string()),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 300, 500);

    const all = await ctx.db.query("waitlist").order("desc").take(limit);
    const rows = args.status ? all.filter((r) => r.status === args.status) : all;

    const counts = { pending: 0, confirmed: 0, invited: 0 };
    const bySource: Record<string, number> = {};
    for (const r of all) {
      if (r.status in counts) counts[r.status as keyof typeof counts] += 1;
      const source = r.source ?? "direct";
      bySource[source] = (bySource[source] ?? 0) + 1;
    }

    return {
      counts,
      bySource: Object.entries(bySource)
        .map(([source, count]) => ({ source, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 10),
      truncated: all.length >= limit,
      rows: rows.map((r) => ({
        _id: String(r._id),
        email: r.email,
        source: r.source ?? null,
        referrer: r.referrer ?? null,
        status: r.status,
        createdAt: r.createdAt,
      })),
    };
  },
});

// Marking someone invited mints a real code attributed to the operator, so
// the label and the entitlement can never drift apart — "invited" with no
// issued code would be a lie the waitlist tells the next operator.
export const markInvited = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    waitlistId: v.id("waitlist"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = await requireCallerExternalId(ctx);
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const entry = await ctx.db.get(args.waitlistId);
    if (!entry) throw new Error("admin: waitlist entry not found");
    if (entry.status === "invited") {
      return { ok: true, changed: false, code: null };
    }

    const operator = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", actor))
      .unique();
    if (!operator) throw new Error("admin: operator user record not found");

    // Retry on the (vanishingly unlikely) collision rather than inserting a
    // duplicate code that would break redemption.
    let code = generateInviteCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const clash = await ctx.db
        .query("inviteCodes")
        .withIndex("by_code", (q) => q.eq("code", code))
        .unique();
      if (!clash) break;
      code = generateInviteCode();
    }

    await ctx.db.insert("inviteCodes", {
      code,
      createdBy: operator._id,
      createdAt: Date.now(),
    });
    await ctx.db.patch(entry._id, { status: "invited" });
    if (entry.status === "pending" || entry.status === "confirmed") {
      await bumpWaitlistCounts(ctx, { from: entry.status, to: "invited" });
    }

    await writeAudit(ctx, {
      actor,
      action: "waitlist.invite",
      targetType: "waitlist",
      targetId: String(entry._id),
      before: { status: entry.status, email: entry.email },
      after: { status: "invited", code },
      reason,
    });
    return { ok: true, changed: true, code };
  },
});

// ─── Admin mutations ────────────────────────────────────────────────

export const setLaunchMode = mutation({
  args: {
    callerExternalId: v.string(),
    launchMode: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!["invite-only", "open"].includes(args.launchMode)) {
      throw new Error("admin: launchMode must be 'invite-only' or 'open'");
    }
    if (!args.reason.trim()) throw new Error("admin: reason required");

    const existing = await ctx.db
      .query("platformSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .unique();

    const now = Date.now();
    const payload = {
      key: SETTINGS_KEY,
      launchMode: args.launchMode,
      invitesPerUser: existing?.invitesPerUser ?? DEFAULT_INVITES_PER_USER,
      updatedAt: now,
      updatedBy: actor,
    };

    if (existing) {
      const before = { ...existing };
      await ctx.db.patch(existing._id, payload);
      await writeAudit(ctx, {
        actor,
        action: "platform.launchMode.update",
        targetType: "config",
        targetId: SETTINGS_KEY,
        before,
        after: payload,
        reason: args.reason,
      });
    } else {
      await ctx.db.insert("platformSettings", payload);
      await writeAudit(ctx, {
        actor,
        action: "platform.launchMode.create",
        targetType: "config",
        targetId: SETTINGS_KEY,
        before: null,
        after: payload,
        reason: args.reason,
      });
    }

    return { ok: true };
  },
});

export const setInvitesPerUser = mutation({
  args: {
    callerExternalId: v.string(),
    invitesPerUser: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (args.invitesPerUser < 1 || args.invitesPerUser > 50) {
      throw new Error("admin: invitesPerUser must be between 1 and 50");
    }
    if (!args.reason.trim()) throw new Error("admin: reason required");

    const existing = await ctx.db
      .query("platformSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .unique();

    const now = Date.now();
    const payload = {
      key: SETTINGS_KEY,
      launchMode: existing?.launchMode ?? "open",
      invitesPerUser: args.invitesPerUser,
      updatedAt: now,
      updatedBy: actor,
    };

    if (existing) {
      await ctx.db.patch(existing._id, payload);
    } else {
      await ctx.db.insert("platformSettings", payload);
    }

    await writeAudit(ctx, {
      actor,
      action: "platform.invitesPerUser.update",
      targetType: "config",
      targetId: SETTINGS_KEY,
      before: { invitesPerUser: existing?.invitesPerUser ?? DEFAULT_INVITES_PER_USER },
      after: { invitesPerUser: args.invitesPerUser },
      reason: args.reason,
    });

    return { ok: true };
  },
});
