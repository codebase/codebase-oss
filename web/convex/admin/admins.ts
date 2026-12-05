/**
 * Admin · Operations → Admins.
 *
 * Lists users with a tracked role (founder / admin / staff / qa / tester)
 * plus the QA testers that exist only as audit markers on usageLog rows
 * (token-authenticated sessions that never minted a real user).
 *
 * Role assignment is founder-only and writes an audit entry.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireFounderActor } from "./auth";
import { writeAudit } from "./audit";

const ADMIN_ROLES = ["founder", "admin", "staff"] as const;
const TRACKED_ROLES = ["founder", "admin", "staff", "qa", "tester"] as const;

// ─── Summary counts for the Admins page header strip ────────────────
export const summary = query({
  args: { callerExternalId: v.string() },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const counts: Record<string, number> = {
      founder: 0,
      admin: 0,
      staff: 0,
      qa: 0,
      tester: 0,
    };
    for (const role of Object.keys(counts)) {
      const rows = await ctx.db
        .query("users")
        .withIndex("by_role", (q) => q.eq("role", role))
        .take(2000);
      counts[role] = rows.length;
    }
    // Count QA-only tokens (usageLog rows with qaUserId but no matching user).
    const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const qaRows = await ctx.db
      .query("usageLog")
      .withIndex("by_qaUserId")
      .order("desc")
      .take(2000);
    const qaOnlyIds = new Set<string>();
    for (const r of qaRows) {
      if (!r.qaUserId || r.timestamp < since) continue;
      qaOnlyIds.add(r.qaUserId);
    }
    // Strip IDs that are already normal users.
    for (const id of Array.from(qaOnlyIds)) {
      const existing = await ctx.db
        .query("users")
        .withIndex("by_externalId", (q) => q.eq("externalId", id))
        .unique();
      if (existing) qaOnlyIds.delete(id);
    }
    return {
      counts,
      qaTokenOnly: qaOnlyIds.size,
    };
  },
});

// ─── List users carrying a role + QA-only identities from usageLog ──
export const list = query({
  args: {
    callerExternalId: v.string(),
    role: v.optional(v.string()),
    windowMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const windowMs = args.windowMs ?? 30 * 24 * 60 * 60 * 1000;
    const since = Date.now() - windowMs;

    // Seed the carrier set with every user holding a tracked role.
    const carriers = new Map<
      string,
      {
        externalId: string;
        email: string | null;
        name: string | null;
        role: string;
        source: "user" | "qa-usage";
        userConvexId: string | null;
        createdAt: number | null;
      }
    >();

    const allUsers = args.role
      ? await ctx.db
          .query("users")
          .withIndex("by_role", (q) => q.eq("role", args.role!))
          .collect()
      : (
          await Promise.all(
            TRACKED_ROLES.map((r) =>
              ctx.db
                .query("users")
                .withIndex("by_role", (q) => q.eq("role", r))
                .collect(),
            ),
          )
        ).flat();

    for (const u of allUsers) {
      if (!u.role) continue;
      carriers.set(u.externalId, {
        externalId: u.externalId,
        email: u.email ?? null,
        name: u.name ?? null,
        role: u.role,
        source: "user",
        userConvexId: String(u._id),
        createdAt: u.createdAt,
      });
    }

    // Add QA testers that only exist as qaUserId markers on usageLog.
    // Only query usage rows if we're not already filtering to a single role
    // that excludes qa.
    if (!args.role || args.role === "qa") {
      const qaRows = await ctx.db
        .query("usageLog")
        .withIndex("by_qaUserId")
        .order("desc")
        .take(2000);
      for (const r of qaRows) {
        if (!r.qaUserId) continue;
        if (r.timestamp < since) continue;
        if (carriers.has(r.qaUserId)) continue;
        carriers.set(r.qaUserId, {
          externalId: r.qaUserId,
          email: null,
          name: null,
          role: "qa",
          source: "qa-usage",
          userConvexId: null,
          createdAt: null,
        });
      }
    }

    // Per-carrier usage aggregates within the window.
    const usageByUser = await rollupUsage(ctx, Array.from(carriers.keys()), since);

    return Array.from(carriers.values())
      .map((c) => ({
        ...c,
        last30d: usageByUser.get(c.externalId) ?? {
          buildCount: 0,
          totalCostMicrodollars: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          lastActiveAt: null,
        },
      }))
      .sort(
        (a, b) =>
          (b.last30d.lastActiveAt ?? 0) - (a.last30d.lastActiveAt ?? 0) ||
          a.externalId.localeCompare(b.externalId),
      );
  },
});

// ─── Assign/remove a tracked role (founder-only) ─────────────────────
export const assignRole = mutation({
  args: {
    callerExternalId: v.string(),
    targetExternalId: v.string(),
    role: v.string(), // "founder" | "admin" | "staff" | "qa" | "tester" | ""
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    const allowed = ["founder", "admin", "staff", "qa", "tester", ""];
    if (!allowed.includes(args.role)) throw new Error("admin: invalid role");

    const target = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.targetExternalId))
      .unique();
    if (!target) throw new Error("admin: target user not found");

    const before = { role: target.role ?? null };
    await ctx.db.patch(target._id, {
      role: args.role === "" ? undefined : args.role,
      updatedAt: Date.now(),
    });

    await writeAudit(ctx, {
      actor,
      action: args.role === "" ? "admin.role.remove" : "admin.role.assign",
      targetType: "user",
      targetId: args.targetExternalId,
      before,
      after: { role: args.role },
      reason: args.reason,
    });
    return { ok: true };
  },
});

// ─── Invite-by-email helper: create an empty placeholder user + role ─
// Used when an operator wants to pre-assign a role before the person
// signs in for the first time. The placeholder row is upgraded in-place
// by users.getOrCreate when the NextAuth flow completes.
export const inviteWithRole = mutation({
  args: {
    callerExternalId: v.string(),
    email: v.string(),
    role: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const { externalId: actor } = await requireFounderActor(ctx);
    if (!args.reason.trim()) throw new Error("admin: reason required");
    const allowed = ["founder", "admin", "staff", "qa", "tester"];
    if (!allowed.includes(args.role)) throw new Error("admin: invalid role");

    const normalized = args.email.trim().toLowerCase();
    if (!normalized.includes("@")) throw new Error("admin: invalid email");

    const existing = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", normalized))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { role: args.role, updatedAt: Date.now() });
      await writeAudit(ctx, {
        actor,
        action: "admin.role.assign",
        targetType: "user",
        targetId: existing.externalId,
        before: { role: existing.role ?? null },
        after: { role: args.role },
        reason: args.reason,
      });
      return { ok: true, userId: existing._id, created: false };
    }

    const placeholder = `invited:${normalized}`;
    const now = Date.now();
    const id = await ctx.db.insert("users", {
      externalId: placeholder,
      email: normalized,
      role: args.role,
      createdAt: now,
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actor,
      action: "admin.role.invite",
      targetType: "user",
      targetId: placeholder,
      before: null,
      after: { email: normalized, role: args.role },
      reason: args.reason,
    });
    return { ok: true, userId: id, created: true };
  },
});

// ─── Helpers ─────────────────────────────────────────────────────────
async function rollupUsage(
  ctx: any,
  externalIds: string[],
  since: number,
): Promise<Map<string, {
  buildCount: number;
  totalCostMicrodollars: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  lastActiveAt: number | null;
}>> {
  const out = new Map<string, {
    buildCount: number;
    totalCostMicrodollars: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    lastActiveAt: number | null;
  }>();
  for (const ext of externalIds) {
    // Pull rows keyed by userId first; include QA rows keyed by qaUserId.
    const asUser: any[] = await ctx.db
      .query("usageLog")
      .withIndex("by_userId", (q: any) => q.eq("userId", ext))
      .order("desc")
      .take(500);
    const asQa: any[] = await ctx.db
      .query("usageLog")
      .withIndex("by_qaUserId", (q: any) => q.eq("qaUserId", ext))
      .order("desc")
      .take(500);
    const seen = new Set<string>();
    const rows = [...asUser, ...asQa].filter((r) => {
      const key = String(r._id);
      if (seen.has(key)) return false;
      seen.add(key);
      return r.timestamp >= since;
    });
    let costMd = 0;
    let inTok = 0;
    let outTok = 0;
    let last: number | null = null;
    for (const r of rows) {
      costMd += r.costMicrodollars ?? 0;
      inTok += r.inputTokens ?? 0;
      outTok += r.outputTokens ?? 0;
      if (!last || r.timestamp > last) last = r.timestamp;
    }
    out.set(ext, {
      buildCount: rows.length,
      totalCostMicrodollars: costMd,
      totalInputTokens: inTok,
      totalOutputTokens: outTok,
      lastActiveAt: last,
    });
  }
  return out;
}

export { ADMIN_ROLES, TRACKED_ROLES };
