import { query, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { requireCallerExternalId } from "./authHelpers";

const SETTINGS_KEY = "main" as const;
const CODE_LENGTH = 8;
export const DEFAULT_INVITES_PER_USER = 2;
const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

function generateCode(): string {
  let code = "";
  const maxUnbiasedByte = 256 - (256 % CODE_ALPHABET.length);
  while (code.length < CODE_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH * 2));
    for (const byte of bytes) {
      if (byte >= maxUnbiasedByte) continue;
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      if (code.length === CODE_LENGTH) break;
    }
  }
  return code;
}

// ─── Public queries ─────────────────────────────────────────────────

export const getLaunchMode = query({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("platformSettings")
      .withIndex("by_key", (q) => q.eq("key", SETTINGS_KEY))
      .unique();
    return {
      launchMode: row?.launchMode ?? "open",
      invitesPerUser: row?.invitesPerUser ?? DEFAULT_INVITES_PER_USER,
    };
  },
});

// Invite codes are bearer credentials. Keep validation behind the rate-limited
// backend instead of exposing an enumerable public Convex query.
export const validateCodeInternal = internalQuery({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const normalized = args.code.trim().toLowerCase();
    if (!normalized) return { valid: false, reason: "empty" };
    const row = await ctx.db
      .query("inviteCodes")
      .withIndex("by_code", (q) => q.eq("code", normalized))
      .unique();
    if (!row) return { valid: false, reason: "not_found" };
    if (row.usedBy) return { valid: false, reason: "already_used" };
    return { valid: true, reason: null };
  },
});

export const getMyInviteCodes = query({
  args: {},
  handler: async (ctx) => {
    const externalId = await requireCallerExternalId(ctx);
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique();
    if (!user) return [];
    const codes = await ctx.db
      .query("inviteCodes")
      .withIndex("by_createdBy", (q) => q.eq("createdBy", user._id))
      .collect();
    return codes.map((c) => ({
      code: c.code,
      used: !!c.usedBy,
      usedAt: c.usedAt ?? null,
      createdAt: c.createdAt,
    }));
  },
});

// ─── Mutations ──────────────────────────────────────────────────────

export const redeemCode = internalMutation({
  args: {
    code: v.string(),
    redeemerExternalId: v.string(),
  },
  handler: async (ctx, args) => {
    const normalized = args.code.trim().toLowerCase();
    const codeRow = await ctx.db
      .query("inviteCodes")
      .withIndex("by_code", (q) => q.eq("code", normalized))
      .unique();
    if (!codeRow) throw new Error("Invalid invite code");
    if (codeRow.usedBy) throw new Error("Invite code already used");

    const redeemer = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", args.redeemerExternalId))
      .unique();
    if (!redeemer) throw new Error("User not found");

    // Can't use your own code
    if (codeRow.createdBy === redeemer._id) {
      throw new Error("Cannot use your own invite code");
    }

    await ctx.db.patch(codeRow._id, {
      usedBy: redeemer._id,
      usedAt: Date.now(),
    });

    await ctx.db.patch(redeemer._id, {
      invitedByUserId: codeRow.createdBy,
      invitedViaCode: normalized,
      invitedAt: Date.now(),
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

// Called internally after user creation to mint their invite codes.
export const mintCodesForUser = internalMutation({
  args: {
    userId: v.id("users"),
    count: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("inviteCodes")
      .withIndex("by_createdBy", (q) => q.eq("createdBy", args.userId))
      .collect();
    if (existing.length >= args.count) return;

    const toCreate = args.count - existing.length;
    const now = Date.now();
    for (let i = 0; i < toCreate; i++) {
      let code: string | null = null;
      // Retry on collision (astronomically unlikely with 8-char codes).
      for (let attempts = 0; attempts < 5; attempts++) {
        const candidate = generateCode();
        const dup = await ctx.db
          .query("inviteCodes")
          .withIndex("by_code", (q) => q.eq("code", candidate))
          .unique();
        if (!dup) {
          code = candidate;
          break;
        }
      }
      if (!code) throw new Error("Unable to generate a unique invite code");
      await ctx.db.insert("inviteCodes", {
        code,
        createdBy: args.userId,
        createdAt: now,
      });
    }
  },
});
