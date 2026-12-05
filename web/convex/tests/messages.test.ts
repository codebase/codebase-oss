import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api, internal } from "../_generated/api";

describe("messages", () => {
  it("append inserts a message", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(internal.messages.append, {
      sessionId: "s1",
      role: "user",
      content: "hello",
    });
    const count = await t.query(api.messages.countBySessionId, { sessionId: "s1" });
    expect(count).toBe(1);
  });

  it("appendBatch inserts multiple messages", async () => {
    const t = convexTest({ schema } as any);
    const ids = await t.mutation(internal.messages.appendBatch, {
      messages: [
        { sessionId: "s1", role: "user", content: "a" },
        { sessionId: "s1", role: "assistant", content: "b" },
        { sessionId: "s1", role: "user", content: "c" },
      ],
    });
    expect(ids.length).toBe(3);
    const count = await t.query(api.messages.countBySessionId, { sessionId: "s1" });
    expect(count).toBe(3);
  });

  it("getBySessionIdPaginated returns paginated results", async () => {
    const t = convexTest({ schema } as any);
    // Insert messages with explicit timestamps for deterministic ordering
    await t.mutation(internal.messages.appendBatch, {
      messages: [
        { sessionId: "s1", role: "user", content: "m1", timestamp: 1000 },
        { sessionId: "s1", role: "assistant", content: "m2", timestamp: 2000 },
        { sessionId: "s1", role: "user", content: "m3", timestamp: 3000 },
        { sessionId: "s1", role: "assistant", content: "m4", timestamp: 4000 },
      ],
    });
    // First page (newest 2)
    const page1 = await t.query(api.messages.getBySessionIdPaginated, {
      sessionId: "s1",
      limit: 2,
    });
    expect(page1.messages.length).toBe(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeDefined();
  });

  it("deleteBySessionId removes all messages", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(internal.messages.append, { sessionId: "s1", role: "user", content: "hi" });
    await t.mutation(internal.messages.append, { sessionId: "s1", role: "assistant", content: "hello" });
    const deleted = await t.mutation(internal.messages.deleteBySessionId, { sessionId: "s1" });
    expect(deleted).toBe(2);
    expect(await t.query(api.messages.countBySessionId, { sessionId: "s1" })).toBe(0);
  });

  it("countBySessionId returns 0 for empty session", async () => {
    const t = convexTest({ schema } as any);
    const count = await t.query(api.messages.countBySessionId, { sessionId: "empty" });
    expect(count).toBe(0);
  });
});
