import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../schema";
import { internal } from "../_generated/api";
import { modules } from "./test.setup";

// Product audit B2: an anonymous session/project moves to the signed-in user
// who presents its anonymous id — and to nobody else.
describe("claimAnonymous", () => {
  const ct = () => convexTest({ schema, modules } as any);

  async function seed(t: ReturnType<typeof ct>, userId = "anon_abc") {
    await t.mutation(internal.sessions.create, {
      sessionId: "s1", userId, projectId: "p1", projectDir: "/tmp/p1",
      model: "d4f", provider: "codebase", state: "idle", projectType: "static", originalPrompt: "a todo app",
    });
    await t.mutation(internal.projects.create, {
      projectId: "p1", uuid: "00000000-0000-4000-8000-000000000001", userId, sessionId: "s1",
      slug: "todo", projectDir: "/tmp/p1", type: "static",
    });
  }

  it("moves session and project to the signed-in user", async () => {
    const t = ct(); await seed(t);
    expect(await t.mutation(internal.sessions.claimAnonymous, { sessionId: "s1", anonUserId: "anon_abc", newUserId: "alice@x.io" })).toEqual({ claimed: true });
    expect(await t.mutation(internal.projects.claimAnonymous, { projectId: "p1", anonUserId: "anon_abc", newUserId: "alice@x.io" })).toEqual({ claimed: true });
    expect((await t.query(internal.sessions.get, { sessionId: "s1" }))?.userId).toBe("alice@x.io");
    expect(await t.mutation(internal.sessions.claimAnonymous, { sessionId: "s1", anonUserId: "anon_abc", newUserId: "alice@x.io" })).toMatchObject({ claimed: true, reason: "already-owned" });
  });

  it("refuses a mismatched anonymous id, a non-anonymous source, or an anonymous destination", async () => {
    const t = ct(); await seed(t);
    expect(await t.mutation(internal.sessions.claimAnonymous, { sessionId: "s1", anonUserId: "anon_other", newUserId: "bob@x.io" })).toMatchObject({ claimed: false, reason: "owner-mismatch" });
    expect(await t.mutation(internal.sessions.claimAnonymous, { sessionId: "s1", anonUserId: "anon_abc", newUserId: "anon_zzz" })).toMatchObject({ claimed: false, reason: "invalid-owner" });
    const t2 = ct(); await seed(t2, "carol@x.io");
    expect(await t2.mutation(internal.sessions.claimAnonymous, { sessionId: "s1", anonUserId: "carol@x.io", newUserId: "mallory@x.io" })).toMatchObject({ claimed: false, reason: "not-anonymous" });
    expect((await t2.query(internal.sessions.get, { sessionId: "s1" }))?.userId).toBe("carol@x.io");
  });
});
