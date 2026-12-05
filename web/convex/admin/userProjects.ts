/**
 * Per-user project visibility for the admin Users drawer.
 *
 * Returns each project owned by the user along with its current preview
 * verdict, build counts, and the last error reason/hint when the latest
 * verdict is `failed`. Powers the "Projects" panel in AdminUsers and the
 * surface that lets operators see *exactly* what's blocking a customer.
 */
import { query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";

const DAY_MS = 24 * 60 * 60 * 1000;

export const list = query({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);

    const projects = await ctx.db
      .query("projects")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .order("desc")
      .take(limit);

    let totalProjects = 0;
    let failingProjects = 0;
    let readyProjects = 0;
    let buildingProjects = 0;

    const rows = projects.map((p) => {
      totalProjects += 1;
      const status = p.previewState?.status ?? p.status;
      if (status === "failed") failingProjects += 1;
      else if (status === "ready" || status === "completed") readyProjects += 1;
      else if (status === "building") buildingProjects += 1;

      const failed = p.previewState?.status === "failed" ? p.previewState : null;
      return {
        projectId: p.projectId,
        uuid: p.uuid,
        name: p.name ?? p.slug ?? p.projectId,
        slug: p.slug,
        type: p.type,
        status: p.status,
        previewStatus: p.previewState?.status ?? null,
        visibility: p.visibility,
        scaffoldId: p.scaffoldId ?? null,
        buildCount: p.buildCount ?? 0,
        fileCount: p.fileCount ?? 0,
        firstReadyAt: p.firstReadyAt ?? null,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        lastError: failed
          ? {
              reason: failed.error.reason,
              hint: failed.error.hint,
              missing: failed.error.missing ?? null,
              protectedModified: failed.error.protectedModified ?? null,
              buildLogTail: failed.error.buildLog ?? null,
              validatedAt: failed.validatedAt,
              buildId: failed.buildId,
            }
          : null,
      };
    });

    return {
      generatedAt: Date.now(),
      totals: {
        projects: totalProjects,
        ready: readyProjects,
        building: buildingProjects,
        failing: failingProjects,
      },
      rows,
    };
  },
});

// ─── Blockers feed for the user drawer ────────────────────────────────
// Returns the user's open blockers in priority order:
//   1. Projects with previewState.status === "failed" (active build failures)
//   2. Recent build_failed usageLog rows (last 24h, capped at 25)
//
// Lets the operator see at a glance "what is broken for this user RIGHT NOW"
// and gives them the error reason + log tail to drop into a support reply.
export const blockers = query({
  args: {
    callerExternalId: v.string(),
    externalId: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.callerExternalId);
    const since = Date.now() - DAY_MS;

    const projects = await ctx.db
      .query("projects")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .collect();

    const failedProjects = projects.filter(
      (p) => p.previewState?.status === "failed",
    );

    const recentUsage = await ctx.db
      .query("usageLog")
      .withIndex("by_userId", (q) => q.eq("userId", args.externalId))
      .order("desc")
      .take(200);
    const recentFailures = recentUsage
      .filter((u) => u.timestamp >= since && u.buildOutcome === "failed")
      .slice(0, 25);

    return {
      generatedAt: Date.now(),
      activeProjectFailures: failedProjects.map((p) => {
        const failed = p.previewState as Extract<
          typeof p.previewState,
          { status: "failed" }
        >;
        return {
          projectId: p.projectId,
          uuid: p.uuid,
          name: p.name ?? p.slug ?? p.projectId,
          reason: failed.error.reason,
          hint: failed.error.hint,
          buildLogTail: failed.error.buildLog ?? null,
          validatedAt: failed.validatedAt,
          updatedAt: p.updatedAt,
        };
      }),
      recentFailedBuilds24h: recentFailures.map((u) => ({
        timestamp: u.timestamp,
        model: u.model,
        provider: u.provider,
        sessionId: u.sessionId,
      })),
    };
  },
});
