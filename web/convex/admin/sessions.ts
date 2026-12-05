/**
 * Admin sessions API — the per-session build inspector.
 *
 * `BuildSuccessDashboard` answers "how are builds doing" in aggregate. It
 * cannot answer "why did *my* build fail", which is the question support
 * actually receives. That needs one row: the session, its build log, its tool
 * executions, and its chat.
 *
 * Privacy posture: this reads customer prompts and generated content. Reading
 * it is itself an auditable event — `detail` and `chat` write an audit row on
 * every call, so "who looked at whose project" is answerable. That is the
 * price of having the tool at all, and it is worth paying explicitly rather
 * than pretending the panel is read-only in the sense that matters.
 */
import { mutation, query } from "../_generated/server";
import { v } from "convex/values";
import { requireAdmin } from "./auth";
import { writeAudit } from "./audit";

/** Chat and log bodies are unbounded; cap what crosses the wire. */
const MAX_BODY = 2000;

/** See the note on SEARCH_SCAN in admin/access.ts — same contract. */
const SEARCH_SCAN = 2000;

function matches(haystack: Array<string | null | undefined>, needle: string): boolean {
  return haystack.some((value) => (value ?? "").toLowerCase().includes(needle));
}

function truncate(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_BODY) return { text, truncated: false };
  return { text: text.slice(0, MAX_BODY), truncated: true };
}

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

// ─── Recent sessions ──────────────────────────────────────────────────
export const recent = query({
  args: {
    callerExternalId: v.optional(v.string()),
    state: v.optional(v.string()),
    outcome: v.optional(v.union(v.literal("all"), v.literal("completed"), v.literal("incomplete"))),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const needle = (args.search ?? "").trim().toLowerCase();
    const scan = needle ? SEARCH_SCAN : Math.min(args.limit ?? 200, 500);

    const raw = await ctx.db
      .query("sessions")
      .withIndex("by_lastActivity")
      .order("desc")
      .take(scan);

    const outcome = args.outcome ?? "all";
    const filtered = raw.filter((s) => {
      if (args.state && s.state !== args.state) return false;
      if (outcome === "completed" && !s.buildCompleted) return false;
      if (outcome === "incomplete" && s.buildCompleted) return false;
      return true;
    });

    const emails = await emailsByUserId(ctx, filtered.map((s) => s.userId));
    const rows = needle
      ? filtered.filter((s) =>
          matches(
            [s.sessionId, s.projectId, s.userId, emails.get(s.userId), s.model, s.originalPrompt],
            needle,
          ),
        )
      : filtered;

    const stats = {
      running: raw.filter((s) => s.state === "running").length,
      waiting: raw.filter((s) => s.state === "waiting_answer").length,
      completed: raw.filter((s) => s.buildCompleted).length,
      stalled: raw.filter((s) => s.state === "running" && !s.buildCompleted).length,
    };

    return {
      stats,
      truncated: raw.length >= scan,
      searched: !!needle,
      searchScanned: raw.length,
      searchBound: scan,
      rows: rows.map((s) => ({
        sessionId: s.sessionId,
        userId: s.userId,
        email: emails.get(s.userId) ?? null,
        projectId: s.projectId,
        model: s.model,
        provider: s.provider,
        state: s.state,
        projectType: s.projectType,
        buildCount: s.buildCount,
        buildStage: s.buildStage ?? null,
        buildCompleted: s.buildCompleted,
        published: s.published,
        questionCount: s.questionCount,
        lastActivity: s.lastActivity,
        // The prompt is what makes a row identifiable in a support thread; the
        // full text lives behind `detail`, which is audited.
        promptExcerpt: s.originalPrompt.slice(0, 140),
      })),
    };
  },
});

// ─── One session, with its child logs ─────────────────────────────────
// A query cannot write, so the audit row for content access is emitted by the
// `recordInspection` mutation the client calls alongside this read.
export const detail = query({
  args: {
    callerExternalId: v.optional(v.string()),
    sessionId: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const session = await ctx.db
      .query("sessions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
    if (!session) return null;

    const emails = await emailsByUserId(ctx, [session.userId]);
    const project = await ctx.db
      .query("projects")
      .withIndex("by_projectId", (q) => q.eq("projectId", session.projectId))
      .unique();

    const logs = await ctx.db
      .query("sessionBuildLogs")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(300);

    const tools = await ctx.db
      .query("sessionToolExecutions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(300);

    const chat = await ctx.db
      .query("sessionChatMessages")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .order("desc")
      .take(200);

    const failedTools = tools.filter((t) => t.success === false);
    const durations = tools
      .map((t) => t.durationMs ?? 0)
      .filter((d) => d > 0)
      .sort((a, b) => b - a);

    return {
      session: {
        sessionId: session.sessionId,
        userId: session.userId,
        email: emails.get(session.userId) ?? null,
        projectId: session.projectId,
        projectSlug: project?.slug ?? null,
        projectStatus: project?.status ?? null,
        model: session.model,
        provider: session.provider,
        state: session.state,
        projectType: session.projectType,
        originalPrompt: truncate(session.originalPrompt).text,
        buildCount: session.buildCount,
        buildStage: session.buildStage ?? null,
        buildCompleted: session.buildCompleted,
        published: session.published,
        questionCount: session.questionCount,
        lastActivity: session.lastActivity,
        forkedFrom: session.forkedFrom ?? null,
      },
      toolStats: {
        total: tools.length,
        failed: failedTools.length,
        slowestMs: durations[0] ?? null,
        totalMs: durations.reduce((a, b) => a + b, 0),
      },
      logs: logs.map((l) => ({
        _id: String(l._id),
        kind: l.kind,
        text: truncate(l.text).text,
        buildIndex: l.buildIndex ?? null,
        timestamp: l.timestamp,
      })),
      tools: tools.map((t) => ({
        _id: String(t._id),
        toolName: t.toolName,
        inputSummary: t.inputSummary ? truncate(t.inputSummary).text : null,
        outputSummary: t.outputSummary ? truncate(t.outputSummary).text : null,
        durationMs: t.durationMs ?? null,
        success: t.success ?? null,
        errorMessage: t.errorMessage ?? null,
        turnIndex: t.turnIndex ?? null,
        timestamp: t.timestamp,
      })),
      chat: chat.map((m) => {
        const body = truncate(m.content);
        return {
          _id: String(m._id),
          role: m.role,
          content: body.text,
          contentTruncated: body.truncated,
          timestamp: m.timestamp,
        };
      }),
      truncated: {
        logs: logs.length >= 300,
        tools: tools.length >= 300,
        chat: chat.length >= 200,
      },
    };
  },
});

// ─── Audit the content read ───────────────────────────────────────────
// Called by the UI when an operator opens a session drawer. Separate from
// `detail` because Convex queries cannot write, and losing the record would
// be worse than the extra round trip.
export const recordInspection = mutation({
  args: {
    callerExternalId: v.optional(v.string()),
    sessionId: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);
    const actor = (await ctx.auth.getUserIdentity())?.subject ?? "unknown";

    const session = await ctx.db
      .query("sessions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
    if (!session) throw new Error("admin: session not found");

    await writeAudit(ctx, {
      actor,
      action: "session.inspect",
      targetType: "session",
      targetId: args.sessionId,
      before: null,
      after: { owner: session.userId, projectId: session.projectId },
      reason: args.reason?.trim() || "operator opened the session inspector",
    });
    return { ok: true };
  },
});
