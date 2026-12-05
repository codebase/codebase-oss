/**
 * Admin ops queue — one read that answers "what needs a human right now".
 *
 * The operator surfaces each own a queue, and every one of them was invisible
 * from `/admin`: an operator had to already know the URL to discover that four
 * DSARs were breaching their statutory deadline. A dashboard whose alerts only
 * exist on the page you have to think to visit is not an alert system.
 *
 * Counts only, deliberately. This runs on every Home load, so it reads the
 * cheapest index per queue and returns no row detail and no PII — the pages
 * themselves are where an operator sees who and what.
 */
import { query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";
import { SLA_DAYS } from "./privacy";

const DAY_MS = 24 * 60 * 60 * 1000;
const STALE_WEBHOOK_CLAIM_MS = 5 * 60 * 1000;
/** Matches the "looks alive and isn't" threshold on /admin/delivery. */
const STALLED_DEPLOY_MS = 60 * 60 * 1000;

/** Per-queue read bound. Counts at or above this are reported as a floor. */
const SCAN = 500;

export type QueueKey =
  | "privacy"
  | "privacyBreaching"
  | "fraud"
  | "stuckWebhooks"
  | "failedDomains"
  | "failedDeploys"
  | "expiredCredentials";

export const summary = query({
  args: { callerExternalId: v.optional(v.string()) },
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();

    // ─── Privacy: open DSARs, and how many are past the statutory clock ──
    const openPrivacy = await ctx.db
      .query("privacyRequests")
      .withIndex("by_status", (q) => q.eq("status", "pending_review"))
      .take(SCAN);
    const privacyBreaching = openPrivacy.filter(
      (r) => now - r.requestedAt > SLA_DAYS * DAY_MS,
    ).length;

    // ─── Referrals: flags the hourly sweep raised and nobody reviewed ────
    const pendingFraud = await ctx.db
      .query("fraudFlags")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(SCAN);

    // ─── Billing: claims the webhook handler never completed ─────────────
    const webhookRows = await ctx.db
      .query("stripeWebhookEvents")
      .withIndex("by_processedAt")
      .order("desc")
      .take(SCAN);
    const stuckWebhooks = webhookRows.filter(
      // A row with no status predates the claim flow and means "processed".
      (r) => (r.status ?? "processed") === "processing" &&
        now - r.processedAt > STALE_WEBHOOK_CLAIM_MS,
    ).length;

    // ─── Delivery: custom domains whose DNS answer was wrong ─────────────
    const failedDomains = await ctx.db
      .query("projectDomains")
      .withIndex("by_cnameStatus", (q) => q.eq("cnameStatus", "failed"))
      .take(SCAN);

    // ─── Delivery: failed or wedged deploys in the last 24h ──────────────
    const deployRows = await ctx.db
      .query("deployments")
      .withIndex("by_createdAt")
      .order("desc")
      .take(SCAN);
    const since = now - DAY_MS;
    const failedDeploys = deployRows.filter(
      (d) =>
        (d.status === "error" && d.createdAt >= since) ||
        ((d.status === "pending" || d.status === "building") &&
          now - d.createdAt > STALLED_DEPLOY_MS),
    ).length;

    // ─── Secrets: credentials already past their expiry ──────────────────
    const credentials = await ctx.db
      .query("credentialVault")
      .withIndex("by_updatedAt")
      .order("desc")
      .take(SCAN);
    const expiredCredentials = credentials.filter(
      (c) => c.expiresAt && c.expiresAt <= now,
    ).length;

    const counts: Record<QueueKey, number> = {
      privacy: openPrivacy.length,
      privacyBreaching,
      fraud: pendingFraud.length,
      stuckWebhooks,
      failedDomains: failedDomains.length,
      failedDeploys,
      expiredCredentials,
    };

    // Any queue that filled its read bound makes its count a floor. Say which,
    // rather than letting a capped number read as a total.
    const atBound: QueueKey[] = [];
    if (openPrivacy.length >= SCAN) atBound.push("privacy");
    if (pendingFraud.length >= SCAN) atBound.push("fraud");
    if (webhookRows.length >= SCAN) atBound.push("stuckWebhooks");
    if (failedDomains.length >= SCAN) atBound.push("failedDomains");
    if (deployRows.length >= SCAN) atBound.push("failedDeploys");
    if (credentials.length >= SCAN) atBound.push("expiredCredentials");

    return {
      counts,
      atBound,
      scanBound: SCAN,
      slaDays: SLA_DAYS,
      generatedAt: now,
    };
  },
});
