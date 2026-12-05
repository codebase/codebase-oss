/**
 * Project Domains — Convex module for production domain bindings (Q-20).
 *
 * Manages the mapping between hostnames and published projects.
 * Three domain types: auto ({uuid}.codebase.app), slug ({name}.codebase.app),
 * and cname (user's own domain).
 *
 * The backend services (cloudflareService, cdnPublishService) handle the
 * external side effects (DNS records, CDN uploads). This module owns
 * only the Convex state.
 */
import { internalQuery, internalMutation, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { isReservedSlug } from "./reservedSlugs";

const deployTargetValidator = v.union(
  v.literal("codebase"),
  v.literal("vercel"),
  v.literal("netlify"),
);

// ─── Queries ──────────────────────────────────────────────────────────

/** List all domains for a project. */
export const listByProject = internalQuery({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    return await ctx.db
      .query("projectDomains")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .collect();
  },
});

/** List all domains for a user. Backend-owned only. */
export const listByUser = internalQuery({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    return await ctx.db
      .query("projectDomains")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
  },
});

/** Look up a domain by hostname (used by the routing middleware). */
export const getByHostname = internalQuery({
  args: { hostname: v.string() },
  handler: async (ctx, { hostname }) => {
    return await ctx.db
      .query("projectDomains")
      .withIndex("by_hostname", (q) => q.eq("hostname", hostname.toLowerCase()))
      .unique();
  },
});

// Hostnames under the platform's own zones are never customer domains:
// registering one would route platform or other customers' traffic.
const PLATFORM_ZONES = ["codebase.guru", "codebase.tools", "codebase.design", "codebase.app"];

function isPlatformHostname(hostname: string): boolean {
  return PLATFORM_ZONES.some((zone) => hostname === zone || hostname.endsWith(`.${zone}`));
}

const PENDING_CNAME_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ─── Mutations ────────────────────────────────────────────────────────

/** Register an auto-subdomain on first publish. Idempotent. */
export const registerAuto = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
    hostname: v.string(),
    cdnPrefix: v.optional(v.string()),
    cloudflareDnsRecordId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("projectDomains")
      .withIndex("by_hostname", (q) => q.eq("hostname", args.hostname.toLowerCase()))
      .unique();

    if (existing) {
      // A redeploy of the same project only: another project re-registering
      // the hostname would repoint the live site at its own artifact.
      if (existing.projectId !== args.projectId) {
        throw new Error(`Hostname "${args.hostname}" belongs to another project`);
      }
      // A takedown holds until an admin restores it; neither a republish nor
      // a rollback may put new content behind the suspended hostname.
      if (existing.suspendedAt) {
        throw new Error(`Hostname "${args.hostname}" has been taken down`);
      }
      // Update CDN prefix and DNS record on redeploy
      await ctx.db.patch(existing._id, {
        cdnPrefix: args.cdnPrefix ?? existing.cdnPrefix,
        cloudflareDnsRecordId: args.cloudflareDnsRecordId ?? existing.cloudflareDnsRecordId,
        updatedAt: Date.now(),
      });
      return existing._id;
    }

    return await ctx.db.insert("projectDomains", {
      projectId: args.projectId,
      userId: args.userId,
      hostname: args.hostname.toLowerCase(),
      type: "auto",
      deployTarget: "codebase",
      cdnPrefix: args.cdnPrefix,
      cloudflareDnsRecordId: args.cloudflareDnsRecordId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

/**
 * Owner unpublish of the hosted site: the automatic hostname stops serving
 * (the edge 404s without a cdnPrefix) while the row, any takedown on it, and
 * every artifact stay, so a later publish or rollback restores the site.
 */
export const unpublishAuto = internalMutation({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    const domains = await ctx.db
      .query("projectDomains")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .collect();
    const auto = domains.find((d) => d.type === "auto");
    if (!auto?.cdnPrefix) return { unpublished: false };
    await ctx.db.patch(auto._id, { cdnPrefix: undefined, updatedAt: Date.now() });
    return { unpublished: true };
  },
});

/**
 * Claim a vanity slug subdomain. Fails if the slug is reserved or taken.
 * Returns whether this call created the claim and the DNS record id the
 * claim already holds, so the caller creates DNS once and only releases a
 * claim it made itself.
 */
export const claimSlug = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
    slug: v.string(),
    cdnPrefix: v.optional(v.string()),
    cloudflareDnsRecordId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    if (isReservedSlug(args.slug)) {
      throw new Error(`Slug "${args.slug}" is reserved`);
    }
    const zoneDomain = "codebase.app"; // could be configurable
    const hostname = `${args.slug.toLowerCase()}.${zoneDomain}`;

    // Check slug availability
    const existing = await ctx.db
      .query("projectDomains")
      .withIndex("by_hostname", (q) => q.eq("hostname", hostname))
      .unique();

    if (existing && existing.projectId !== args.projectId) {
      throw new Error(`Slug "${args.slug}" is already taken`);
    }

    if (existing) {
      const cloudflareDnsRecordId = args.cloudflareDnsRecordId ?? existing.cloudflareDnsRecordId;
      await ctx.db.patch(existing._id, {
        cdnPrefix: args.cdnPrefix ?? existing.cdnPrefix,
        cloudflareDnsRecordId,
        updatedAt: Date.now(),
      });
      return { domainId: existing._id, created: false, cloudflareDnsRecordId };
    }

    const domainId = await ctx.db.insert("projectDomains", {
      projectId: args.projectId,
      userId: args.userId,
      hostname,
      type: "slug",
      deployTarget: "codebase",
      cdnPrefix: args.cdnPrefix,
      cloudflareDnsRecordId: args.cloudflareDnsRecordId,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return { domainId, created: true, cloudflareDnsRecordId: args.cloudflareDnsRecordId };
  },
});

/**
 * Undo a slug claim whose DNS record could not be created. Leaves any claim
 * of another project, or one that already owns a DNS record, untouched.
 */
export const releaseSlug = internalMutation({
  args: { projectId: v.string(), slug: v.string() },
  handler: async (ctx, args) => {
    const hostname = `${args.slug.toLowerCase()}.codebase.app`;
    const existing = await ctx.db
      .query("projectDomains")
      .withIndex("by_hostname", (q) => q.eq("hostname", hostname))
      .unique();
    if (!existing || existing.type !== "slug" || existing.projectId !== args.projectId) return false;
    if (existing.cloudflareDnsRecordId) return false;
    await ctx.db.delete(existing._id);
    return true;
  },
});

/** Register a custom CNAME domain (pending verification). */
export const registerCname = internalMutation({
  args: {
    projectId: v.string(),
    userId: v.string(),
    hostname: v.string(),
    deployTarget: deployTargetValidator,
    deployTargetUrl: v.optional(v.string()),
    cnameTarget: v.string(),
  },
  handler: async (ctx, args) => {
    const normalized = args.hostname.toLowerCase().replace(/\.$/, "");
    if (isPlatformHostname(normalized)) {
      throw new Error(`"${args.hostname}" is a platform hostname and cannot be registered`);
    }

    const existing = await ctx.db
      .query("projectDomains")
      .withIndex("by_hostname", (q) => q.eq("hostname", normalized))
      .unique();

    if (existing) {
      // An unverified claim does not hold a hostname forever; after the
      // pending window anyone who can point DNS at us may claim it.
      const stalePending = existing.type === "cname"
        && existing.cnameStatus === "pending"
        && Date.now() - existing.createdAt > PENDING_CNAME_TTL_MS;
      if (!stalePending) {
        throw new Error(`Domain "${args.hostname}" is already registered`);
      }
      await ctx.db.delete(existing._id);
    }

    return await ctx.db.insert("projectDomains", {
      projectId: args.projectId,
      userId: args.userId,
      hostname: normalized,
      type: "cname",
      deployTarget: args.deployTarget,
      deployTargetUrl: args.deployTargetUrl,
      cnameTarget: args.cnameTarget,
      cnameStatus: "pending",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  },
});

/** Update CNAME verification status (called by verification cron). */
export const updateCnameStatus = internalMutation({
  args: {
    hostname: v.string(),
    cnameStatus: v.union(v.literal("pending"), v.literal("verified"), v.literal("failed")),
    verifiedAt: v.optional(v.number()),
    cloudflareDnsRecordId: v.optional(v.string()),
    cloudflareCustomHostnameId: v.optional(v.string()),
    tlsStatus: v.optional(v.union(
      v.literal("pending"),
      v.literal("provisioned"),
      v.literal("expired"),
      v.literal("failed"),
    )),
  },
  handler: async (ctx, args) => {
    const domain = await ctx.db
      .query("projectDomains")
      .withIndex("by_hostname", (q) => q.eq("hostname", args.hostname.toLowerCase()))
      .unique();

    if (!domain) return;

    await ctx.db.patch(domain._id, {
      cnameStatus: args.cnameStatus,
      verifiedAt: args.verifiedAt,
      cloudflareDnsRecordId: args.cloudflareDnsRecordId ?? domain.cloudflareDnsRecordId,
      cloudflareCustomHostnameId: args.cloudflareCustomHostnameId ?? domain.cloudflareCustomHostnameId,
      tlsStatus: args.tlsStatus,
      updatedAt: Date.now(),
    });
  },
});

/** Remove a domain binding. */
export const remove = internalMutation({
  args: {
    hostname: v.string(),
    userId: v.string(),
  },
  handler: async (ctx, args) => {
    const domain = await ctx.db
      .query("projectDomains")
      .withIndex("by_hostname", (q) => q.eq("hostname", args.hostname.toLowerCase()))
      .unique();

    if (!domain) return;
    if (domain.userId !== args.userId) throw new Error("Not your domain");

    await ctx.db.delete(domain._id);
  },
});

// ─── Internal: CNAME verification cron ────────────────────────────────

/** Get all domains with pending CNAME status (for the verification cron). */
export const listPendingCnames = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("projectDomains")
      .withIndex("by_cnameStatus", (q) => q.eq("cnameStatus", "pending"))
      .collect();
  },
});

/**
 * Cron action: verify pending CNAME domains via DNS resolution.
 * Runs as an action (not a mutation) because it makes external DNS queries.
 * For each verified domain, schedules a mutation to update the status.
 */
export const verifyCnameCron = internalAction({
  args: {},
  handler: async (ctx) => {
    // Read pending domains
    const pending: Array<{ hostname: string; cnameTarget?: string }> = await ctx.runQuery(
      internal.projectDomains.listPendingCnames,
    );
    if (pending.length === 0) return;

    for (const domain of pending) {
      if (!domain.cnameTarget) continue;
      try {
        // DNS resolution — works in Convex actions (Node runtime)
        const dns = await import("node:dns/promises");
        const records = await dns.resolveCname(domain.hostname);
        const target = domain.cnameTarget.toLowerCase();
        const verified = records.some(
          (r: string) => r.toLowerCase() === target || r.toLowerCase().endsWith(`.${target}`),
        );

        if (verified) {
          await ctx.runMutation(internal.projectDomains.updateCnameStatus, {
            hostname: domain.hostname,
            cnameStatus: "verified",
            verifiedAt: Date.now(),
            tlsStatus: "pending", // Cloudflare for SaaS handles TLS automatically
          });
        }
        // Not verified yet — leave as pending, will retry next cron tick
      } catch {
        // ENOTFOUND / ENODATA — CNAME not set yet, leave as pending
      }
    }
  },
});
