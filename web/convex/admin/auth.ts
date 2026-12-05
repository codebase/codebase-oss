/**
 * Admin role enforcement.
 *
 * Two-layer defense for /admin:
 * 1. URL passkey gate (checked in Next.js middleware — see web/middleware.ts).
 * 2. Role check on every admin Convex call (this file).
 *
 * The passkey alone is obscurity. The role check is the real gate.
 */
import type { QueryCtx, MutationCtx } from "../_generated/server";
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { callerExternalId, requireCallerExternalId } from "../authHelpers";

export type AdminRole = "founder" | "admin" | "staff";

// Roles granting /admin access — keep this set tight. qa/tester/influencer
// are *tracked* roles (for audit + filtering in Operations → Admins /
// Marketing) but MUST NOT unlock the operator surface.
const ROLES: Set<string> = new Set(["founder", "admin", "staff"]);
const ASSIGNABLE_ROLES: Set<string> = new Set([
  "founder",
  "admin",
  "staff",
  "qa",
  "tester",
  "influencer",
]);

/**
 * Throws unless the *verified* caller (from the Convex auth token, not a
 * client-supplied argument) holds an admin role. Returns the role on success.
 *
 * The `_legacyExternalId` parameter is accepted for source compatibility with
 * the ~100 existing `requireAdmin(ctx, args.callerExternalId)` call-sites but is
 * deliberately IGNORED — trusting it was the admin-takeover hole (B1). Identity
 * now comes only from `ctx.auth.getUserIdentity()`. The arg can be dropped from
 * call-sites and validators in a later mechanical cleanup.
 */
export async function requireAdmin(
  ctx: QueryCtx | MutationCtx,
  _legacyExternalId?: string,
): Promise<AdminRole> {
  return (await requireAdminActor(ctx)).role;
}

/**
 * Same check as `requireAdmin`, but also hands back the verified externalId.
 * Mutations that write an audit row must attribute it to this value — never
 * to `args.callerExternalId`, which is whatever the browser chose to send and
 * would let one operator sign another's name to a change.
 */
export async function requireAdminActor(
  ctx: QueryCtx | MutationCtx,
): Promise<{ role: AdminRole; externalId: string }> {
  const externalId = await requireCallerExternalId(ctx);
  const user = await ctx.db
    .query("users")
    .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
    .unique();
  if (!user?.role || !ROLES.has(user.role)) {
    throw new Error("admin: forbidden");
  }
  return { role: user.role as AdminRole, externalId };
}

/** Role-gated version that only allows "founder". `_legacyExternalId` ignored. */
export async function requireFounder(
  ctx: QueryCtx | MutationCtx,
  _legacyExternalId?: string,
): Promise<void> {
  await requireFounderActor(ctx);
}

/** Founder-only guard that also returns the verified externalId for audit attribution. */
export async function requireFounderActor(
  ctx: QueryCtx | MutationCtx,
): Promise<{ externalId: string }> {
  const { role, externalId } = await requireAdminActor(ctx);
  if (role !== "founder") throw new Error("admin: founder role required");
  return { externalId };
}

// ─── Query: am I an admin? Returns role or null. ───────────────────
// Called from the client after passkey gate to populate the UI.
export const me = query({
  // externalId is accepted for call-site compatibility but ignored; the answer
  // is derived from the verified token so a caller can only learn *their own*
  // role, never probe someone else's by passing their id.
  args: { externalId: v.optional(v.string()) },
  handler: async (ctx) => {
    const externalId = await callerExternalId(ctx);
    if (!externalId) return { role: null, userId: null };
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique();
    if (!user?.role || !ROLES.has(user.role)) return { role: null, userId: null };
    return { role: user.role as AdminRole, userId: user._id, email: user.email };
  },
});

// ─── Query: does any founder exist? Drives bootstrap-button visibility. ───
// Public because the *existence* of a founder is not sensitive — the
// mutation is the one that enforces the self-promotion rule.
export const anyFounder = query({
  args: {},
  handler: async (ctx) => {
    const founder = await ctx.db
      .query("users")
      .withIndex("by_role", (q) => q.eq("role", "founder"))
      .first();
    return { exists: !!founder };
  },
});


/** Constant-time string compare so the bootstrap token can't be timed out. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ─── Founder-bootstrap mutation: assign role ─────────────────────
// Only callable if NO user currently has role="founder" (first-run bootstrap)
// OR if the caller is already a founder.
export const assignRole = mutation({
  args: {
    // Accepted for call-site compatibility; ignored. The caller identity is
    // taken from the verified token, closing the self-promotion hole (B2).
    callerExternalId: v.optional(v.string()),
    targetExternalId: v.string(),
    role: v.string(), // "founder" | "admin" | "staff" | ""  (empty string removes)
    // Deploy-time secret required for the one-time founder bootstrap.
    bootstrapToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // The verified caller (token subject) — never a client-supplied arg.
    const caller = await requireCallerExternalId(ctx);

    // Check bootstrap condition
    const anyFounder = await ctx.db
      .query("users")
      .withIndex("by_role", (q) => q.eq("role", "founder"))
      .first();

    if (!anyFounder) {
      // Bootstrap: the verified caller must be promoting *themselves* to
      // founder AND present the deploy-time FOUNDER_BOOTSTRAP_TOKEN. Without
      // the token, the first signup on a fresh deployment owned the entire
      // admin surface (launch T0.7). Unset token = bootstrap closed.
      if (caller !== args.targetExternalId || args.role !== "founder") {
        throw new Error("admin: bootstrap allows only self-promotion to founder");
      }
      const expected = process.env.FOUNDER_BOOTSTRAP_TOKEN;
      if (!expected) {
        throw new Error("admin: founder bootstrap token is not configured on this deployment");
      }
      if (!args.bootstrapToken || !constantTimeEqual(args.bootstrapToken, expected)) {
        throw new Error("admin: invalid founder bootstrap token");
      }
    } else {
      // Post-bootstrap: only a founder may assign roles
      await requireFounder(ctx);
    }

    const target = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.targetExternalId))
      .unique();
    if (!target) throw new Error("admin: target user not found");

    if (args.role !== "" && !ASSIGNABLE_ROLES.has(args.role)) {
      throw new Error("admin: invalid role");
    }

    await ctx.db.patch(target._id, {
      role: args.role === "" ? undefined : args.role,
      updatedAt: Date.now(),
    });

    return { ok: true, targetId: target._id, role: args.role };
  },
});
