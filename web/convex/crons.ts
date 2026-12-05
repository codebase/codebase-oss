/**
 * Convex Crons — Scheduled cleanup tasks.
 *
 * Replaces: setInterval() cleanup in routes/oauth.js.
 * Runs via Convex's built-in cron scheduler.
 */
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Clean up expired OAuth codes and revoked tokens every hour
crons.interval(
  "cleanup expired OAuth codes and tokens",
  { hours: 1 },
  internal.oauth.cleanup,
);

// Hourly: delete dynamically registered connector clients that never
// completed an authorization within 24 hours.
crons.interval(
  "prune abandoned OAuth client registrations",
  { hours: 1 },
  internal.oauth.pruneAbandonedClients,
  {},
);

// Daily: compact stale session message history into LZ4 blobs.
// 08:00 UTC = 01:00 PT — off-peak for US users.
crons.daily(
  "compact session message history",
  { hourUTC: 8, minuteUTC: 0 },
  internal.compactHistory.compactAllStaleSessions,
);

// Every 5 min: mark builds stuck in previewState.status === 'building' for
// >20 minutes as failed. Prevents an orphaned build (process crash, Convex
// outage mid-write, container eviction) from leaving the frontend stuck on
// an infinite "Building..." spinner. Validator-as-gate §4 step 10.
crons.interval(
  "fail stuck preview builds",
  { minutes: 5 },
  internal.projects.failStuckBuilds,
);

// Hourly: drop Stripe webhook dedupe rows older than 30 days.
crons.interval(
  "prune processed Stripe webhook events",
  { hours: 1 },
  internal.stripeWebhookEvents.cleanup,
  {},
);

// Hourly: drop rate-limit denial audits older than 30 days.
crons.interval(
  "prune rate-limit denial audits",
  { hours: 1 },
  internal.rateLimits.pruneAudits,
  {},
);

// Hourly: drop debit idempotency receipts past their retention window.
crons.interval(
  "prune credit debit receipts",
  { hours: 1 },
  internal.credits.pruneCreditDebits,
  {},
);

// Hourly: process any missed referral tier payouts and run fraud sweep
crons.interval(
  "referral tier payouts and fraud sweep",
  { hours: 1 },
  internal.referrals.processTierPayouts,
);
crons.interval(
  "referral fraud sweep",
  { hours: 1 },
  internal.referrals.fraudSweep,
);

// Every 5 min: verify pending CNAME domains via DNS resolution (Q-20)
crons.interval(
  "verify pending CNAME domains",
  { minutes: 5 },
  internal.projectDomains.verifyCnameCron,
);

// Hourly: scan recent usage for margin-bleed + cooldown-bust patterns and
// raise abuse flags for the /admin/abuse queue. Idempotent — duplicate
// flags within an open-flag window are suppressed by the sweep itself.
crons.interval(
  "admin abuse auto-sweep",
  { hours: 1 },
  internal.admin.abuse.sweepInternal,
  {},
);

// Daily at 00:05 UTC: capture the MRR/ARR/user/build snapshot so the
// lifecycle dashboard can render real historical trend lines instead of
// point-in-time numbers. Idempotent — re-running on the same day overwrites.
crons.daily(
  "capture lifecycle metrics snapshot",
  { hourUTC: 0, minuteUTC: 5 },
  internal.admin.lifecycle.captureSnapshot,
  {},
);

export default crons;
