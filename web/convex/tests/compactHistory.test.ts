import { describe, it, expect } from "vitest";
import { testAnon } from "./auth.helpers";
import { api, internal } from "../_generated/api";

/**
 * Compaction tests. These exercise the internalMutation directly via
 * convex-test, which exposes internal functions under `t.mutation(internal.*)`.
 *
 * The LZ4 wasm module is imported eagerly at module load (see lz4.ts), so
 * no extra setup is needed here.
 */
describe("compactHistory", () => {
  async function seedSession(t: any, sessionId: string, count: number) {
    // Seed a session row so the compactor has a target.
    await t.run(async (ctx: any) => {
      await ctx.db.insert("sessions", {
        sessionId,
        userId: "u1",
        projectId: "p1",
        projectDir: "/tmp/p1",
        model: "m",
        provider: "p",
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
        lastActivity: Date.now(),
      });
    });

    // Seed messages in ascending timestamp order.
    const msgs = Array.from({ length: count }, (_, i) => ({
      sessionId,
      role: i % 2 === 0 ? "user" : "assistant",
      content: `message #${i}`,
      timestamp: 1000 + i,
    }));
    await t.mutation(internal.messages.appendBatch, { messages: msgs });
  }

  it("skips sessions below threshold", async () => {
    const t = testAnon();
    await seedSession(t, "s1", 100);
    const result: any = await t.action(
      internal.compactHistory.compactSession,
      { sessionId: "s1" },
    );
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe("below_threshold");
    const live = await t.query(api.messages.countBySessionId, {
      sessionId: "s1",
    });
    expect(live).toBe(100);
  });

  it("compacts old rows and leaves LIVE_WINDOW live", async () => {
    const t = testAnon();
    await seedSession(t, "s2", 250);
    const result: any = await t.action(
      internal.compactHistory.compactSession,
      { sessionId: "s2" },
    );
    expect(result.compacted).toBe(200);
    expect(result.totalInBlob).toBe(200);

    const live = await t.query(api.messages.countBySessionId, {
      sessionId: "s2",
    });
    expect(live).toBe(50);

    const session = await t.run(async (ctx: any) =>
      ctx.db
        .query("sessions")
        .withIndex("by_sessionId", (q: any) => q.eq("sessionId", "s2"))
        .unique(),
    );
    expect(session.compressedHistoryId).toBeDefined();
    expect(session.compressedHistoryCount).toBe(200);
  });

  it("merges existing blob with new tail on repeated runs", async () => {
    const t = testAnon();
    await seedSession(t, "s3", 250);

    // First pass: 200 into blob, 50 live.
    await t.action(internal.compactHistory.compactSession, {
      sessionId: "s3",
    });

    // Append another 200 messages so we cross the threshold again.
    const more = Array.from({ length: 200 }, (_, i) => ({
      sessionId: "s3",
      role: "user",
      content: `later #${i}`,
      timestamp: 2000 + i,
    }));
    await t.mutation(internal.messages.appendBatch, { messages: more });

    // Second pass should merge with the existing blob.
    const result: any = await t.action(
      internal.compactHistory.compactSession,
      { sessionId: "s3" },
    );
    expect(result.compacted).toBeGreaterThan(0);
    // Blob should contain the original 200 plus the new absorbed rows.
    expect(result.totalInBlob).toBe(200 + result.compacted);

    const live = await t.query(api.messages.countBySessionId, {
      sessionId: "s3",
    });
    expect(live).toBe(50);
  });
});
