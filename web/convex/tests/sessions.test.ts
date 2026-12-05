import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

const SESSION_ARGS = {
  sessionId: "s1",
  userId: "u1",
  projectId: "p1",
  projectDir: "/tmp/p1",
  model: "test-model",
  provider: "test",
  state: "idle",
  projectType: "static",
  originalPrompt: "build me an app",
};

async function insertLegacySession(t: ReturnType<typeof convexTest>, overrides: Record<string, any> = {}) {
  return await t.run(async (ctx: any) => {
    return await ctx.db.insert("sessions", {
      ...SESSION_ARGS,
      qaHistory: [],
      questionHistory: [],
      questionCount: 0,
      chatHistory: [],
      followUpHistory: [],
      buildCount: 0,
      buildLedger: [],
      published: false,
      buildCompleted: false,
      lastActivity: Date.now(),
      ...overrides,
    });
  });
}

describe("sessions", () => {
  it("create inserts session with default arrays", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);
    const session = await t.query(api.sessions.get, { sessionId: "s1" });
    expect(session).toMatchObject({
      sessionId: "s1",
      qaHistory: [],
      chatHistory: [],
      followUpHistory: [],
      buildCount: 0,
      published: false,
      buildCompleted: false,
    });
  });

  it("get returns null for non-existent sessionId", async () => {
    const t = convexTest({ schema } as any);
    const session = await t.query(api.sessions.get, { sessionId: "nope" });
    expect(session).toBeNull();
  });

  it("get tolerates legacy duplicate session rows and returns the latest", async () => {
    const t = convexTest({ schema } as any);
    await insertLegacySession(t, { sessionId: "s-dupe", state: "idle", lastActivity: 100 });
    await insertLegacySession(t, { sessionId: "s-dupe", state: "running", lastActivity: 200 });

    const session = await t.query(api.sessions.get, { sessionId: "s-dupe" });
    expect(session!.state).toBe("running");
  });

  it("listByUser returns sessions ordered by lastActivity desc", async () => {
    const t = convexTest({ schema } as any);
    // Small delays between mutations so Date.now() is strictly monotonic —
    // vitest 4.x runs fast enough that back-to-back mutations can land in
    // the same millisecond, making lastActivity ordering non-deterministic.
    await t.mutation(api.sessions.create, { ...SESSION_ARGS, sessionId: "s1" });
    await new Promise((r) => setTimeout(r, 2));
    await t.mutation(api.sessions.create, { ...SESSION_ARGS, sessionId: "s2" });
    await new Promise((r) => setTimeout(r, 2));
    // Touch s1 to make it more recent than s2
    await t.mutation(api.sessions.touch, { sessionId: "s1" });
    const sessions = await t.query(api.sessions.listByUser, { userId: "u1" });
    expect(sessions.length).toBe(2);
    expect(sessions[0]!.sessionId).toBe("s1");
  });

  it("listByUser respects limit", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, { ...SESSION_ARGS, sessionId: "s1" });
    await t.mutation(api.sessions.create, { ...SESSION_ARGS, sessionId: "s2" });
    const sessions = await t.query(api.sessions.listByUser, { userId: "u1", limit: 1 });
    expect(sessions.length).toBe(1);
  });

  it("listByUser dedupes legacy duplicate session rows", async () => {
    const t = convexTest({ schema } as any);
    await insertLegacySession(t, { sessionId: "s-dupe", lastActivity: 100 });
    await insertLegacySession(t, { sessionId: "s-dupe", lastActivity: 200 });
    await insertLegacySession(t, { sessionId: "s-other", lastActivity: 150 });

    const sessions = await t.query(api.sessions.listByUser, { userId: "u1" });
    expect(sessions.map((s) => s.sessionId).sort()).toEqual(["s-dupe", "s-other"]);
  });

  it("update patches fields and refreshes lastActivity", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);
    const before = await t.query(api.sessions.get, { sessionId: "s1" });
    await t.mutation(internal.sessions.update, {
      sessionId: "s1",
      userId: "u1",
      state: "running",
      buildCount: 3,
    });
    const after = await t.query(api.sessions.get, { sessionId: "s1" });
    expect(after!.state).toBe("running");
    expect(after!.buildCount).toBe(3);
    expect(after!.lastActivity).toBeGreaterThanOrEqual(before!.lastActivity);
  });

  it("update is a soft no-op for non-existent sessionId", async () => {
    const t = convexTest({ schema } as any);
    // Fire-and-forget callers (useBuildLogPersist, backend write-through)
    // race session creation, so update must not throw when the row is
    // missing — it should silently no-op like touch().
    await expect(
      t.mutation(internal.sessions.update, { sessionId: "nope", state: "running" })
    ).resolves.toBeNull();
    const missing = await t.query(api.sessions.get, { sessionId: "nope" });
    expect(missing).toBeNull();
  });

  it("updateBuildLog persists the owner's bounded timeline", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);

    await expect(t.mutation(internal.sessions.updateBuildLog, {
      sessionId: "s1",
      userId: "u1",
      buildLogEntries: [{ message: "Build complete" }],
      toolExecutionLog: [{ tool: "write_file" }],
    })).resolves.toBe(true);

    const session = await t.query(api.sessions.get, { sessionId: "s1" });
    expect(session?.buildLogEntries).toEqual([{ message: "Build complete" }]);
    expect(session?.toolExecutionLog).toEqual([{ tool: "write_file" }]);
  });

  it("updateBuildLog fails closed for missing or mismatched owners", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);

    await expect(t.mutation(internal.sessions.updateBuildLog, {
      sessionId: "missing",
      userId: "u1",
      buildLogEntries: [],
      toolExecutionLog: [],
    })).resolves.toBe(false);
    await expect(t.mutation(internal.sessions.updateBuildLog, {
      sessionId: "s1",
      userId: "attacker",
      buildLogEntries: [{ message: "hijacked" }],
      toolExecutionLog: [],
    })).resolves.toBe(false);

    const session = await t.query(api.sessions.get, { sessionId: "s1" });
    expect(session?.buildLogEntries).toBeUndefined();
  });

  it("touch updates only lastActivity", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);
    const before = await t.query(api.sessions.get, { sessionId: "s1" });
    await t.mutation(api.sessions.touch, { sessionId: "s1" });
    const after = await t.query(api.sessions.get, { sessionId: "s1" });
    expect(after!.lastActivity).toBeGreaterThanOrEqual(before!.lastActivity);
    expect(after!.state).toBe(before!.state);
  });

  it("touch can skip recently active sessions", async () => {
    const t = convexTest({ schema } as any);
    await insertLegacySession(t, { sessionId: "s-recent", lastActivity: Date.now() });
    const before = await t.query(api.sessions.get, { sessionId: "s-recent" });

    const touched = await t.mutation(api.sessions.touch, {
      sessionId: "s-recent",
      minIntervalMs: 60_000,
    });

    const after = await t.query(api.sessions.get, { sessionId: "s-recent" });
    expect(touched).toBe(false);
    expect(after!.lastActivity).toBe(before!.lastActivity);
  });

  it("update and touch do not throw when legacy duplicates exist", async () => {
    const t = convexTest({ schema } as any);
    await insertLegacySession(t, { sessionId: "s-dupe", state: "idle", lastActivity: 100 });
    await insertLegacySession(t, { sessionId: "s-dupe", state: "waiting_answer", lastActivity: 200 });

    await expect(
      t.mutation(internal.sessions.update, { sessionId: "s-dupe", state: "running", userId: "u1" })
    ).resolves.toBeNull();
    await expect(
      t.mutation(api.sessions.touch, { sessionId: "s-dupe" })
    ).resolves.toBe(true);

    const session = await t.query(api.sessions.get, { sessionId: "s-dupe" });
    expect(session!.state).toBe("running");
  });

  it("remove deletes session and cascades to messages", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);
    await t.mutation(internal.messages.append, { sessionId: "s1", role: "user", content: "hi" });
    await t.mutation(internal.messages.append, { sessionId: "s1", role: "assistant", content: "hello" });
    expect(await t.query(api.messages.countBySessionId, { sessionId: "s1" })).toBe(2);

    await t.mutation(internal.sessions.remove, { sessionId: "s1", userId: "u1" });
    expect(await t.query(api.sessions.get, { sessionId: "s1" })).toBeNull();
    expect(await t.query(api.messages.countBySessionId, { sessionId: "s1" })).toBe(0);
  });

  it("remove clears all legacy duplicate session rows", async () => {
    const t = convexTest({ schema } as any);
    await insertLegacySession(t, { sessionId: "s-dupe", lastActivity: 100 });
    await insertLegacySession(t, { sessionId: "s-dupe", lastActivity: 200 });

    await t.mutation(internal.sessions.remove, { sessionId: "s-dupe", userId: "u1" });
    const rows = await t.run(async (ctx: any) => {
      return await ctx.db
        .query("sessions")
        .withIndex("by_sessionId", (q: any) => q.eq("sessionId", "s-dupe"))
        .collect();
    });
    expect(rows).toHaveLength(0);
  });

  it("update and remove enforce ownership when userId is omitted (code-73zu)", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);
    await expect(
      t.mutation(internal.sessions.update, { sessionId: "s1", state: "hijacked" })
    ).rejects.toThrow("Only the session owner");
    await expect(
      t.mutation(internal.sessions.remove, { sessionId: "s1" })
    ).rejects.toThrow("Only the session owner");
    await expect(
      t.mutation(internal.sessions.update, { sessionId: "s1", state: "hijacked", userId: "attacker" })
    ).rejects.toThrow("Only the session owner");
  });

  it("save creates minimal session on first call", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.save, {
      userId: "u1",
      sessionId: "s-new",
      name: "My Session",
    });
    const session = await t.query(api.sessions.get, { sessionId: "s-new" });
    expect(session).toMatchObject({
      sessionId: "s-new",
      userId: "u1",
      name: "My Session",
      state: "idle",
    });
  });

  it("save upserts on second call", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.save, {
      userId: "u1",
      sessionId: "s-up",
      name: "First",
    });
    await t.mutation(api.sessions.save, {
      userId: "u1",
      sessionId: "s-up",
      name: "Updated",
      model: "new-model",
    });
    const session = await t.query(api.sessions.get, { sessionId: "s-up" });
    expect(session!.name).toBe("Updated");
    expect(session!.model).toBe("new-model");
  });

  it("save never moves an anonymous session to another caller", async () => {
    // testAs loads this checkout's modules explicitly (test.setup glob).
    const t = testAs("anon_victim");
    await t.mutation(api.sessions.save, { userId: "anon_victim", sessionId: "s-anon", name: "Mine" });
    await expect(
      t.mutation(api.sessions.save, { userId: "attacker@example.com", sessionId: "s-anon", name: "Taken" })
    ).rejects.toThrow("Only the session owner");
    const session = await t.query(api.sessions.get, { sessionId: "s-anon" });
    expect(session!.userId).toBe("anon_victim");
    expect(session!.name).toBe("Mine");
  });

  it("create is idempotent when a sessionId already exists", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.sessions.create, SESSION_ARGS);
    await t.mutation(api.sessions.create, { ...SESSION_ARGS, state: "running" });

    const rows = await t.run(async (ctx: any) => {
      return await ctx.db
        .query("sessions")
        .withIndex("by_sessionId", (q: any) => q.eq("sessionId", "s1"))
        .collect();
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.state).toBe("running");
  });
});
