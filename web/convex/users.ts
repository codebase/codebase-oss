import { query, internalQuery, internalMutation } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { callerExternalId } from "./authHelpers";
import { DEFAULT_INVITES_PER_USER } from "./invites";

// ─── PII / IDOR redaction for public user reads ───────────────────────
// `get` and `getByExternalId` are PUBLIC queries reachable directly by any
// anonymous browser client (NEXT_PUBLIC_CONVEX_URL). Returning the raw row
// would disclose email, walletAddress, stripeCustomerId, role and adminNotes
// for any requested id — a PII/enumeration hole. Callers get the FULL row only
// when the verified token subject IS the target user, or the caller is an
// admin; everyone else receives a non-sensitive public projection. Trusted
// backend flows that need the full row use the *Internal query variants (they
// run under an admin key that carries no user identity).
const ADMIN_ROLES: ReadonlySet<string> = new Set(["founder", "admin", "staff"]);

// Non-sensitive fields only. OMITS email, walletAddress, stripeCustomerId,
// stripeSubscriptionId, role, adminNotes, invitedByUserId, invitedAt, prefs,
// matrixUserId — and externalId, which is the login identifier (the email for
// email-auth users) and so must not leak via an enumerable Convex id.
function publicUserView(user: Doc<"users">) {
  return {
    _id: user._id,
    _creationTime: user._creationTime,
    name: user.name,
    avatarUrl: user.avatarUrl,
    invitedViaCode: user.invitedViaCode,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

async function callerIsAdmin(
  ctx: QueryCtx,
  subject: string | null,
): Promise<boolean> {
  if (!subject) return false;
  const caller = await ctx.db
    .query("users")
    .withIndex("by_externalId", (q) => q.eq("externalId", subject))
    .unique();
  return !!caller?.role && ADMIN_ROLES.has(caller.role);
}

// Full row for self or admin, else the redacted public view.
async function viewForCaller(ctx: QueryCtx, user: Doc<"users"> | null) {
  if (!user) return null;
  const subject = await callerExternalId(ctx);
  if (subject && subject === user.externalId) return user;
  if (await callerIsAdmin(ctx, subject)) return user;
  return publicUserView(user);
}

const userIdentityArgs = {
  externalId: v.string(),
  name: v.optional(v.string()),
  email: v.optional(v.string()),
  avatarUrl: v.optional(v.string()),
  referralCode: v.optional(v.string()),
};

type UserIdentityArgs = {
  externalId: string;
  name?: string;
  email?: string;
  avatarUrl?: string;
  referralCode?: string;
};

async function provisionUser(ctx: MutationCtx, args: UserIdentityArgs) {
  const normalizedExternalId = args.externalId.trim();
  const walletAddress = /^0x[a-fA-F0-9]{40}$/.test(normalizedExternalId) ? normalizedExternalId.toLowerCase() : undefined;
  const existing = await ctx.db
    .query("users")
    .withIndex("by_externalId", (q) => q.eq("externalId", normalizedExternalId))
    .unique();

  if (existing) {
    // Update name/email/avatar if changed
    const updates: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.name && args.name !== existing.name) updates.name = args.name;
    if (args.email && args.email !== existing.email) updates.email = args.email;
    if (args.avatarUrl && args.avatarUrl !== existing.avatarUrl) updates.avatarUrl = args.avatarUrl;
    if (walletAddress && walletAddress !== existing.walletAddress) updates.walletAddress = walletAddress;

    if (Object.keys(updates).length > 1) {
      await ctx.db.patch(existing._id, updates);
    }
    return { userId: existing._id, isNew: false };
  }

  const now = Date.now();
  const userId = await ctx.db.insert("users", {
    externalId: normalizedExternalId,
    name: args.name,
    email: args.email,
    avatarUrl: args.avatarUrl,
    walletAddress,
    createdAt: now,
    updatedAt: now,
  });

  // Create default preferences
  await ctx.db.insert("userPreferences", {
    userId,
    theme: "dark",
    language: "en",
    chatPosition: "left",
    rtl: false,
    sidebarCollapsed: false,
    editorFont: "JetBrains Mono",
    editorFontSize: 14,
    defaultModel: "minimax-m2.7",
    fallbackModel: "zai-glm-4.7",
    autoSelectCheapest: false,
    preferOpenWeight: true,
    showModelCost: true,
    showThinkingTokens: false,
    notifyDeploySuccess: true,
    notifyDeployFailure: true,
    notifyDomainStatus: true,
    notifyInvoiceFailures: true,
    notifySecurityAlerts: true,
    notifyIncidentEmails: true,
    updatedAt: now,
  });

  // Referral signup attribution (no-op if code is absent or invalid)
  if (args.referralCode) {
    await ctx.scheduler.runAfter(0, internal.referrals.attributeSignup, {
      newUserId: userId,
      referralCode: args.referralCode,
    });
  }

  // Mint invite codes for the new user (reads invitesPerUser from settings)
  const settings = await ctx.db
    .query("platformSettings")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .unique();
  const invitesPerUser = settings?.invitesPerUser ?? DEFAULT_INVITES_PER_USER;
  await ctx.scheduler.runAfter(0, internal.invites.mintCodesForUser, {
    userId,
    count: invitesPerUser,
  });

  return { userId, isNew: true };
}

// ─── Get or create user by external ID (NextAuth) ─────────────────────
export const getOrCreate = internalMutation({
  args: userIdentityArgs,
  handler: async (ctx, args) => {
    return (await provisionUser(ctx, args)).userId;
  },
});

// The admission decision and invite redemption happen in one Convex
// transaction. Existing users never need another invite. New users are
// provisioned only after the current launch mode and code state are checked;
// concurrent attempts to reuse one code conflict and retry against `usedBy`.
export const authorizeSignIn = internalMutation({
  args: {
    ...userIdentityArgs,
    inviteCode: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const externalId = args.externalId.trim();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique();

    if (existing) {
      await provisionUser(ctx, args);
      return { allowed: true, reason: "existing_user", isNew: false, inviteRedeemed: false, userId: existing._id };
    }

    const settings = await ctx.db
      .query("platformSettings")
      .withIndex("by_key", (q) => q.eq("key", "main"))
      .unique();
    const inviteOnly = settings?.launchMode === "invite-only";
    const normalizedCode = args.inviteCode?.trim().toLowerCase() || "";
    const codeRow = normalizedCode
      ? await ctx.db
          .query("inviteCodes")
          .withIndex("by_code", (q) => q.eq("code", normalizedCode))
          .unique()
      : null;

    if (inviteOnly && !normalizedCode) {
      return { allowed: false, reason: "invite_required", isNew: true, inviteRedeemed: false };
    }
    if (inviteOnly && !codeRow) {
      return { allowed: false, reason: "invite_invalid", isNew: true, inviteRedeemed: false };
    }
    if (inviteOnly && codeRow?.usedBy) {
      return { allowed: false, reason: "invite_used", isNew: true, inviteRedeemed: false };
    }

    const { userId } = await provisionUser(ctx, args);
    const redeemableCode = codeRow && !codeRow.usedBy ? codeRow : null;
    if (redeemableCode) {
      if (redeemableCode.createdBy === userId) {
        throw new Error("Cannot use your own invite code");
      }
      const now = Date.now();
      await ctx.db.patch(redeemableCode._id, { usedBy: userId, usedAt: now });
      await ctx.db.patch(userId, {
        invitedByUserId: redeemableCode.createdBy,
        invitedViaCode: normalizedCode,
        invitedAt: now,
        updatedAt: now,
      });
    }

    return {
      allowed: true,
      reason: inviteOnly ? "invite_redeemed" : "open",
      isNew: true,
      inviteRedeemed: !!redeemableCode,
      userId,
    };
  },
});

// ─── Get user by external ID ──────────────────────────────────────────
// PUBLIC + browser-reachable. Redacted to a public projection unless the
// verified caller is the target user or an admin (see viewForCaller).
export const getByExternalId = query({
  args: { externalId: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.externalId))
      .unique();
    return viewForCaller(ctx, user);
  },
});

// Full-row lookup for trusted backend/webhook flows. internalQuery — not
// reachable from the browser. Admin-key backend calls carry no user identity,
// so they must use this instead of the redacted public getByExternalId.
export const getByExternalIdInternal = internalQuery({
  args: { externalId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.externalId))
      .unique();
  },
});

// ─── Get user by Convex ID ────────────────────────────────────────────
// PUBLIC + browser-reachable. Same redaction as getByExternalId.
export const get = query({
  args: { id: v.id("users") },
  handler: async (ctx, args) => {
    return viewForCaller(ctx, await ctx.db.get(args.id));
  },
});

// ─── Get user by Stripe customer ID (Q-9 webhook lookup) ────────────
// internalQuery — Stripe webhooks run in the backend under an admin key. There
// is no frontend caller, and exposing it publicly leaked full user rows keyed
// by Stripe customer id.
export const getByStripeCustomerId = internalQuery({
  args: { stripeCustomerId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("users")
      .withIndex("by_stripeCustomerId", (q) =>
        q.eq("stripeCustomerId", args.stripeCustomerId),
      )
      .unique();
  },
});

// ─── Patch user by external ID (Q-9 Stripe linking) ─────────────────
// internalMutation — only the Stripe webhook handler in the backend
// should be able to link a user to a Stripe customer/subscription. A
// public variant would let any caller rewrite any user's Stripe IDs,
// hijacking billing (route payments to attacker's account, or break a
// victim's subscription by pointing it at a bogus Stripe ID).
export const patchByExternalId = internalMutation({
  args: {
    externalId: v.string(),
    patch: v.object({
      stripeCustomerId: v.optional(v.string()),
      stripeSubscriptionId: v.optional(v.string()),
    }),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.externalId))
      .unique();
    if (!user) return null;
    await ctx.db.patch(user._id, { ...args.patch, updatedAt: Date.now() });
    return user._id;
  },
});

// ─── Subscription webhook ordering (launch T1.8) ─────────────────────
// Stripe delivers webhooks at-least-once and in no particular order. A
// customer.subscription.updated that Stripe emitted BEFORE the current state
// can arrive after it and downgrade the plan (upgradePlan refills quota, so
// it also grants a fresh month). One compare-and-set per user, in one
// transaction: an event older than the last applied one is reported stale
// and the caller skips it. Equal timestamps (same second) are allowed
// through because their order is unknowable.
export const claimSubscriptionEvent = internalMutation({
  args: { externalId: v.string(), eventCreated: v.number() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.externalId))
      .unique();
    if (!user) return { stale: false, unknownUser: true };
    const lastApplied = user.subscriptionEventAt ?? 0;
    if (args.eventCreated < lastApplied) return { stale: true, lastApplied };
    if (args.eventCreated > lastApplied) {
      await ctx.db.patch(user._id, { subscriptionEventAt: args.eventCreated, updatedAt: Date.now() });
    }
    return { stale: false };
  },
});
