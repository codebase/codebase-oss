/**
 * Admin delivery API — the hostnames we operate and the deploys we run.
 *
 * Scoped deliberately: Vercel and Netlify have better deploy dashboards than
 * we will write, so the operator value here is in what *we* own —
 * `projectDomains`, where our own cron is the actor, and the failure rows in
 * `deployments` that no per-project view surfaces.
 *
 * `verifyCnameCron` only reads domains in `cnameStatus: "pending"`, so
 * requeuing a failed domain means putting it back into pending — there is no
 * separate retry queue to push into, and inventing one would drift from the
 * cron that actually does the work.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin, requireFounder } from "./auth";
import { writeAudit } from "./audit";

const DAY_MS = 24 * 60 * 60 * 1000;

async function emailsByUserId(ctx: any, ids: string[]) {
  const out = new Map<string, string | null>();
  for (const userId of new Set(ids)) {
    const user = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q: any) => q.eq("externalId", userId))
      .unique();
    out.set(userId, user?.email ?? null);
  }
  return out;
}

// ─── Domains ──────────────────────────────────────────────────────────
export const domains = query({
  args: {
    callerExternalId: v.optional(v.string()),
    status: v.optional(
      v.union(v.literal("all"), v.literal("pending"), v.literal("verified"), v.literal("failed")),
    ),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const limit = Math.min(args.limit ?? 300, 500);
    const status = args.status ?? "all";
    const now = Date.now();

    // Custom domains are the operator's problem; auto/slug hostnames are ours
    // and effectively never fail. Query pending/failed by index, everything
    // else by recency.
    let raw;
    if (status === "all") {
      raw = await ctx.db.query("projectDomains").order("desc").take(limit);
    } else {
      raw = await ctx.db
        .query("projectDomains")
        .withIndex("by_cnameStatus", (q) => q.eq("cnameStatus", status))
        .order("desc")
        .take(limit);
    }

    const emails = await emailsByUserId(ctx, raw.map((d) => d.userId));

    const stats = {
      pendingCname: raw.filter((d) => d.cnameStatus === "pending").length,
      failedCname: raw.filter((d) => d.cnameStatus === "failed").length,
      tlsNotProvisioned: raw.filter(
        (d) => d.cnameStatus === "verified" && d.tlsStatus !== "provisioned",
      ).length,
      custom: raw.filter((d) => d.type === "cname").length,
    };

    return {
      stats,
      truncated: raw.length >= limit,
      rows: raw.map((d) => ({
        _id: String(d._id),
        hostname: d.hostname,
        projectId: d.projectId,
        userId: d.userId,
        email: emails.get(d.userId) ?? null,
        type: d.type,
        deployTarget: d.deployTarget,
        cnameStatus: d.cnameStatus ?? null,
        cnameTarget: d.cnameTarget ?? null,
        tlsStatus: d.tlsStatus ?? null,
        verifiedAt: d.verifiedAt ?? null,
        createdAt: d.createdAt,
        ageDays: Math.floor((now - d.createdAt) / DAY_MS),
      })),
    };
  },
});

// Puts a failed custom domain back into the pending set the verify cron reads.
export const requeueDomain = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    domainId: v.id("projectDomains"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const domain = await ctx.db.get(args.domainId);
    if (!domain) throw new Error("admin: domain not found");
    if (domain.type !== "cname") {
      throw new Error("admin: only custom (cname) domains go through DNS verification");
    }
    if (domain.cnameStatus === "pending") {
      return { ok: true, changed: false };
    }

    await ctx.db.patch(domain._id, {
      cnameStatus: "pending" as const,
      updatedAt: Date.now(),
    });

    await writeAudit(ctx, {
      actor,
      action: "delivery.domain.requeue",
      targetType: "projectDomain",
      targetId: domain.hostname,
      before: { cnameStatus: domain.cnameStatus ?? null, tlsStatus: domain.tlsStatus ?? null },
      after: { cnameStatus: "pending" },
      reason,
    });
    return { ok: true, changed: true };
  },
});

// Frees a hostname — used when a domain is squatted or abusive. Founder-gated
// because the row is deleted, not flagged: the hostname has to become
// claimable again for this to be worth having.
export const releaseHostname = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    domainId: v.id("projectDomains"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    await requireFounder(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";
    const reason = args.reason.trim();
    if (!reason) throw new Error("admin: reason required");

    const domain = await ctx.db.get(args.domainId);
    if (!domain) return { ok: true, changed: false };

    await ctx.db.delete(domain._id);
    await writeAudit(ctx, {
      actor,
      action: "delivery.domain.release",
      targetType: "projectDomain",
      targetId: domain.hostname,
      before: {
        hostname: domain.hostname,
        type: domain.type,
        projectId: domain.projectId,
        owner: domain.userId,
        cloudflareDnsRecordId: domain.cloudflareDnsRecordId ?? null,
      },
      after: null,
      reason,
    });
    // Cloudflare records are not touched from Convex — say so rather than
    // letting the operator assume DNS was cleaned up too.
    return {
      ok: true,
      changed: true,
      cloudflareRecordId: domain.cloudflareDnsRecordId ?? null,
    };
  },
});
