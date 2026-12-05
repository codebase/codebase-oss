import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

const HOUR = 60 * 60 * 1000;

async function seedSession(t: any, over: Record<string, unknown> = {}) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("sessions", {
      sessionId: "sess-1",
      userId: "ext-admin",
      projectId: "proj-1",
      projectDir: "/tmp/p",
      model: "claude-opus-5",
      provider: "anthropic",
      state: "running",
      projectType: "fullstack",
      originalPrompt: "build me a store",
      qaHistory: [],
      questionCount: 0,
      chatHistory: [],
      followUpHistory: [],
      buildCount: 1,
      buildLedger: [],
      published: false,
      buildCompleted: false,
      lastActivity: Date.now(),
      ...over,
    }),
  );
}

describe("admin.sessions guards", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.sessions.recent as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.query(api.admin.sessions.detail as any, {
        callerExternalId: "ext-user",
        sessionId: "sess-1",
      }),
    ).rejects.toThrow(/forbidden/);
  });
});

describe("admin.sessions.recent", () => {
  it("orders by recency across all users and filters by outcome", async () => {
    const t = await seedFounder("ext-admin");
    const now = Date.now();
    await seedSession(t, { sessionId: "old", lastActivity: now - 5 * HOUR, buildCompleted: true });
    await seedSession(t, { sessionId: "new", lastActivity: now });

    const all = (await t.query(api.admin.sessions.recent as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(all.rows.map((r: any) => r.sessionId)).toEqual(["new", "old"]);

    const done = (await t.query(api.admin.sessions.recent as any, {
      callerExternalId: "ext-admin",
      outcome: "completed",
    })) as any;
    expect(done.rows.map((r: any) => r.sessionId)).toEqual(["old"]);
  });

  it("returns only a prompt excerpt in the list, not the whole prompt", async () => {
    const t = await seedFounder("ext-admin");
    await seedSession(t, { originalPrompt: "x".repeat(5000) });
    const data = (await t.query(api.admin.sessions.recent as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(data.rows[0].promptExcerpt.length).toBe(140);
  });
});

describe("admin.sessions.recent search", () => {
  it("matches the full prompt, not the 140-char excerpt the list shows", async () => {
    const t = await seedFounder("ext-admin");
    await seedSession(t, {
      sessionId: "deep",
      originalPrompt: `${"a".repeat(400)} stripe-checkout-bug ${"a".repeat(50)}`,
    });
    await seedSession(t, { sessionId: "other", originalPrompt: "something else" });

    const hit = (await t.query(api.admin.sessions.recent as any, {
      callerExternalId: "ext-admin",
      search: "stripe-checkout-bug",
    })) as any;
    expect(hit.rows.map((r: any) => r.sessionId)).toEqual(["deep"]);
    expect(hit.searched).toBe(true);
    expect(hit.rows[0].promptExcerpt.length).toBe(140);
  });

  it("applies the outcome filter and the search term together", async () => {
    const t = await seedFounder("ext-admin");
    await seedSession(t, { sessionId: "done", buildCompleted: true, model: "opus-5" });
    await seedSession(t, { sessionId: "wip", buildCompleted: false, model: "opus-5" });

    const res = (await t.query(api.admin.sessions.recent as any, {
      callerExternalId: "ext-admin",
      outcome: "completed",
      search: "opus-5",
    })) as any;
    expect(res.rows.map((r: any) => r.sessionId)).toEqual(["done"]);
  });
});

describe("admin.sessions.detail", () => {
  it("returns null for an unknown session rather than throwing", async () => {
    const t = await seedFounder("ext-admin");
    const detail = await t.query(api.admin.sessions.detail as any, {
      callerExternalId: "ext-admin",
      sessionId: "nope",
    });
    expect(detail).toBeNull();
  });

  it("joins the child log tables and truncates oversized chat bodies", async () => {
    const t = await seedFounder("ext-admin");
    await seedSession(t);
    await t.run(async (ctx: any) => {
      await ctx.db.insert("sessionBuildLogs", {
        sessionId: "sess-1", kind: "error", text: "scaffold failed", timestamp: Date.now(),
      });
      await ctx.db.insert("sessionToolExecutions", {
        sessionId: "sess-1", toolName: "write_file", durationMs: 120,
        success: false, errorMessage: "EACCES", timestamp: Date.now(),
      });
      await ctx.db.insert("sessionToolExecutions", {
        sessionId: "sess-1", toolName: "npm_install", durationMs: 90_000,
        success: true, timestamp: Date.now(),
      });
      await ctx.db.insert("sessionChatMessages", {
        sessionId: "sess-1", role: "user", content: "y".repeat(6000), timestamp: Date.now(),
      });
    });

    const detail = (await t.query(api.admin.sessions.detail as any, {
      callerExternalId: "ext-admin",
      sessionId: "sess-1",
    })) as any;

    expect(detail.logs).toHaveLength(1);
    expect(detail.toolStats.total).toBe(2);
    expect(detail.toolStats.failed).toBe(1);
    expect(detail.toolStats.slowestMs).toBe(90_000);
    expect(detail.chat[0].content.length).toBe(2000);
    expect(detail.chat[0].contentTruncated).toBe(true);
  });
});

describe("admin.sessions.recordInspection", () => {
  it("writes an audit row naming the operator and the account inspected", async () => {
    const t = await seedFounder("ext-admin");
    await seedSession(t, { userId: "customer-9" });

    await t.mutation(api.admin.sessions.recordInspection as any, {
      callerExternalId: "ext-admin",
      sessionId: "sess-1",
    });

    const audit = await t.run(async (ctx: any) => ctx.db.query("adminAuditLog").collect());
    const entry = audit.find((a: any) => a.action === "session.inspect");
    expect(entry.targetId).toBe("sess-1");
    expect(entry.after.owner).toBe("customer-9");
    expect(entry.reason).toMatch(/session inspector/);
  });

  it("throws for an unknown session so a bogus id never fabricates an audit row", async () => {
    const t = await seedFounder("ext-admin");
    await expect(
      t.mutation(api.admin.sessions.recordInspection as any, {
        callerExternalId: "ext-admin",
        sessionId: "ghost",
      }),
    ).rejects.toThrow(/session not found/);
  });
});
