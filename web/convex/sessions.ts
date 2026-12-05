/**
 * Convex Sessions — Build session CRUD.
 *
 * Replaces: in-memory Map + Redis cb:session:* + .codebase-metadata.json + PG sessions table
 */
import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

async function sessionsBySessionId(ctx: any, sessionId: string) {
  return await ctx.db
    .query("sessions")
    .withIndex("by_sessionId", (q: any) => q.eq("sessionId", sessionId))
    .collect();
}

async function latestSessionBySessionId(ctx: any, sessionId: string) {
  const rows = await sessionsBySessionId(ctx, sessionId);
  if (rows.length === 0) return null;
  rows.sort((a: any, b: any) => {
    const aActivity = a.lastActivity ?? 0;
    const bActivity = b.lastActivity ?? 0;
    if (aActivity !== bActivity) return bActivity - aActivity;
    return (b._creationTime ?? 0) - (a._creationTime ?? 0);
  });
  return rows[0];
}

// ─── Create a new build session ──────────────────────────────────────
export const create = internalMutation({
  args: {
    sessionId: v.string(),
    userId: v.string(),
    projectId: v.string(),
    projectDir: v.string(),
    model: v.string(),
    provider: v.string(),
    state: v.string(),
    projectType: v.string(),
    originalPrompt: v.string(),
    name: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await latestSessionBySessionId(ctx, args.sessionId);
    if (existing) {
      await ctx.db.patch(existing._id, {
        userId: args.userId,
        projectId: args.projectId,
        projectDir: args.projectDir,
        model: args.model,
        provider: args.provider,
        state: args.state,
        projectType: args.projectType,
        originalPrompt: args.originalPrompt,
        name: args.name ?? existing.name,
        lastActivity: now,
      });
      return existing._id;
    }

    return await ctx.db.insert("sessions", {
      sessionId: args.sessionId,
      userId: args.userId,
      projectId: args.projectId,
      projectDir: args.projectDir,
      model: args.model,
      provider: args.provider,
      state: args.state,
      projectType: args.projectType,
      originalPrompt: args.originalPrompt,
      qaHistory: [],
      questionHistory: [],
      questionCount: 0,
      chatHistory: [],
      followUpHistory: [],
      buildCount: 0,
      buildLedger: [],
      published: false,
      buildCompleted: false,
      lastActivity: now,
      name: args.name,
    });
  },
});

// ─── Get session by sessionId ────────────────────────────────────────
export const get = internalQuery({
  args: { sessionId: v.string() },
  handler: async (ctx, args) => {
    return await latestSessionBySessionId(ctx, args.sessionId);
  },
});

// ─── List sessions by user ──────────────────────────────────────────
export const listByUser = internalQuery({
  args: {
    userId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("sessions")
      .withIndex("by_userId_lastActivity", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(Math.max(args.limit ?? 50, 50) * 3);
    const seen = new Set<string>();
    const deduped = [];
    for (const row of rows) {
      if (seen.has(row.sessionId)) continue;
      seen.add(row.sessionId);
      deduped.push(row);
      if (deduped.length >= (args.limit ?? 50)) break;
    }
    return deduped;
  },
});

// ─── Update session fields ──────────────────────────────────────────
export const update = internalMutation({
  args: {
    sessionId: v.string(),
    userId: v.optional(v.string()),
    state: v.optional(v.string()),
    model: v.optional(v.string()),
    provider: v.optional(v.string()),
    projectType: v.optional(v.string()),
    currentPlan: v.optional(v.string()),
    lastQuestion: v.optional(v.any()),
    questionCount: v.optional(v.number()),
    qaHistory: v.optional(v.array(v.object({ questionId: v.string(), questionText: v.string(), answer: v.string(), isCustom: v.optional(v.boolean()) }))),
    questionHistory: v.optional(v.array(v.any())),
    chatHistory: v.optional(v.array(v.object({ role: v.string(), content: v.string() }))),
    followUpHistory: v.optional(v.array(v.any())),
    buildCount: v.optional(v.number()),
    buildLedger: v.optional(v.array(v.any())),
    buildLogEntries: v.optional(v.array(v.any())),
    toolExecutionLog: v.optional(v.array(v.any())),
    published: v.optional(v.boolean()),
    buildCompleted: v.optional(v.boolean()),
    buildStage: v.optional(v.number()),
    forkedFrom: v.optional(v.string()),
    templateTitle: v.optional(v.string()),
    name: v.optional(v.string()),
    messages: v.optional(v.any()),
    projectPath: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const session = await latestSessionBySessionId(ctx, args.sessionId);

    // Soft no-op if the session row hasn't been created yet. Both real
    // callers (useBuildLogPersist debounced flush, backend agent write-through)
    // are fire-and-forget and can race session creation — throwing here
    // surfaces as a scary "Session not found" console error in Convex's
    // server-error path even though the caller catches the promise.
    if (!session) return;
    if (session.userId && session.userId !== args.userId) {
      throw new Error("Only the session owner can update it");
    }

    const { sessionId: _, userId: _u, ...updates } = args;
    const filtered = Object.fromEntries(
      Object.entries(updates).filter(([, v]) => v !== undefined)
    );

    await ctx.db.patch(session._id, {
      ...filtered,
      lastActivity: Date.now(),
    });
  },
});

// ─── Persist the bounded workspace build log ────────────────────────
export const updateBuildLog = internalMutation({
  args: {
    sessionId: v.string(),
    userId: v.string(),
    buildLogEntries: v.array(v.any()),
    toolExecutionLog: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    const session = await latestSessionBySessionId(ctx, args.sessionId);
    if (!session || session.userId !== args.userId) return false;

    await ctx.db.patch(session._id, {
      buildLogEntries: args.buildLogEntries,
      toolExecutionLog: args.toolExecutionLog,
      lastActivity: Date.now(),
    });
    return true;
  },
});

// ─── Touch session — refresh lastActivity ───────────────────────────
export const touch = internalMutation({
  args: {
    sessionId: v.string(),
    minIntervalMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const session = await latestSessionBySessionId(ctx, args.sessionId);

    if (session) {
      const now = Date.now();
      const minIntervalMs = Math.max(0, args.minIntervalMs ?? 0);
      if (minIntervalMs > 0 && now - (session.lastActivity ?? 0) < minIntervalMs) {
        return false;
      }
      await ctx.db.patch(session._id, { lastActivity: now });
      return true;
    }
    return false;
  },
});

// ─── Delete session ─────────────────────────────────────────────────
export const remove = internalMutation({
  args: {
    sessionId: v.string(),
    userId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const session = await latestSessionBySessionId(ctx, args.sessionId);

    if (session) {
      if (session.userId && session.userId !== args.userId) {
        throw new Error("Only the session owner can delete it");
      }
      // Also delete all associated messages
      const messages = await ctx.db
        .query("messages")
        .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
        .collect();

      for (const msg of messages) {
        await ctx.db.delete(msg._id);
      }

      const sessions = await sessionsBySessionId(ctx, args.sessionId);
      for (const row of sessions) {
        await ctx.db.delete(row._id);
      }
    }
  },
});

// ─── Save session (upsert from tRPC) ───────────────────────────────
export const save = internalMutation({
  args: {
    userId: v.string(),
    sessionId: v.string(),
    name: v.optional(v.string()),
    messages: v.optional(v.any()),
    projectId: v.optional(v.string()),
    model: v.optional(v.string()),
    projectPath: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await latestSessionBySessionId(ctx, args.sessionId);

    const now = Date.now();

    if (existing) {
      // Ownership never moves here. An anonymous session passes to a
      // signed-in user only through claimAnonymousSession, which requires
      // proof of the creating browser; any other caller is refused.
      if (existing.userId !== args.userId) {
        throw new Error("Only the session owner can re-save it");
      }
      await ctx.db.patch(existing._id, {
        name: args.name ?? existing.name,
        messages: args.messages ?? existing.messages,
        projectPath: args.projectPath ?? existing.projectPath,
        model: args.model ?? existing.model,
        lastActivity: now,
      });
      return existing._id;
    }

    // Create minimal session from tRPC save
    return await ctx.db.insert("sessions", {
      sessionId: args.sessionId,
      userId: args.userId,
      projectId: args.projectId ?? "",
      projectDir: "",
      model: args.model ?? "",
      provider: "",
      state: "idle",
      projectType: "static",
      originalPrompt: "",
      qaHistory: [],
      questionCount: 0,
      chatHistory: [],
      followUpHistory: [],
      buildCount: 0,
      buildLedger: [],
      published: false,
      buildCompleted: false,
      lastActivity: now,
      name: args.name ?? `Session ${new Date().toLocaleDateString()}`,
      messages: args.messages,
      projectPath: args.projectPath,
    });
  },
});

// ─── List all sessions (admin/migration) ────────────────────────────
export const listAll = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("sessions").collect();
  },
});

// ─── Patch path fields (migration) ──────────────────────────────────
export const patchPaths = internalMutation({
  args: {
    sessionId: v.string(),
    projectDir: v.optional(v.string()),
    projectPath: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const session = await latestSessionBySessionId(ctx, args.sessionId);

    if (!session) return;

    const updates: Record<string, string> = {};
    if (args.projectDir !== undefined) updates.projectDir = args.projectDir;
    if (args.projectPath !== undefined) updates.projectPath = args.projectPath;

    if (Object.keys(updates).length > 0) {
      await ctx.db.patch(session._id, updates);
    }
  },
});

// ─── Claim an anonymous session after sign-in (product audit B2) ─────────
// The conversion moment used to destroy the work: signing in returned the
// user to a fresh workspace and nothing could reattach the anonymous
// session. The browser still holds the anonymous id, so the authenticated
// connection presents it and ownership moves — only from an anonymous owner
// that matches, only to a real account, only once.
export const claimAnonymous = internalMutation({
  args: { sessionId: v.string(), anonUserId: v.string(), newUserId: v.string() },
  handler: async (ctx, args) => {
    if (!args.anonUserId.startsWith("anon_")) return { claimed: false, reason: "not-anonymous" };
    if (!args.newUserId || args.newUserId === "anonymous" || args.newUserId.startsWith("anon_")) {
      return { claimed: false, reason: "invalid-owner" };
    }
    const row = await ctx.db
      .query("sessions")
      .withIndex("by_sessionId", (q) => q.eq("sessionId", args.sessionId))
      .unique();
    if (!row) return { claimed: false, reason: "not-found" };
    if (row.userId === args.newUserId) return { claimed: true, reason: "already-owned" };
    if (row.userId !== args.anonUserId) return { claimed: false, reason: "owner-mismatch" };
    await ctx.db.patch(row._id, { userId: args.newUserId, lastActivity: Date.now() });
    return { claimed: true };
  },
});
