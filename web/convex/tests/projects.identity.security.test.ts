/**
 * B3 regression: project ownership/visibility must come from the verified token
 * identity, not a client-supplied userId. These prove the cross-tenant IDOR
 * vectors (flip a victim's project public, fork a private project to exfiltrate
 * its prompt, list another user's projects) are closed.
 */
import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { modules } from "./test.setup";
import { asUser } from "./helpers/identity";

const ct = () => convexTest({ schema, modules } as any);

const project = (o: Record<string, unknown>) => ({
  uuid: crypto.randomUUID(),
  sessionId: `sess-${Math.random()}`,
  slug: "p",
  projectDir: "/tmp/p",
  type: "static",
  visibility: "private" as const,
  ...o,
});

describe("project identity is token-bound (B3)", () => {
  it("an attacker cannot flip a victim's project public by spoofing userId", async () => {
    const t = ct();
    await t.mutation(api.projects.create, project({ projectId: "vp", userId: "victim" }));

    // Attacker authenticated as themselves, passing the victim's id as the arg.
    await expect(
      asUser(t, "attacker").mutation(api.projects.setVisibility, {
        projectId: "vp",
        userId: "victim",
        visibility: "public",
      }),
    ).rejects.toThrow(/owner/);

    const p = await asUser(t, "victim").query(api.projects.get, { projectId: "vp" });
    expect(p!.visibility).toBe("private");
  });

  it("an unauthenticated caller cannot change visibility at all", async () => {
    const t = ct();
    await t.mutation(api.projects.create, project({ projectId: "vp", userId: "victim" }));
    await expect(
      t.mutation(api.projects.setVisibility, { projectId: "vp", userId: "victim", visibility: "public" }),
    ).rejects.toThrow(/Unauthenticated/);
  });

  it("a private project owned by someone else cannot be forked (no prompt exfiltration)", async () => {
    const t = ct();
    await t.mutation(
      api.projects.create,
      project({ projectId: "secret", userId: "victim", originalPrompt: "my secret idea" }),
    );
    await expect(
      t.mutation(internal.projects.forkInternal, {
        sourceProjectId: "secret", userId: "attacker", newSessionId: "s-new", newProjectDir: "/tmp/new",
      }),
    ).rejects.toThrow(/private|cannot be forked/);
  });

  it("a public project can be forked, and the fork is owned by the caller", async () => {
    const t = ct();
    await t.mutation(
      api.projects.create,
      project({ projectId: "pub", userId: "author", visibility: "public", originalPrompt: "shared" }),
    );
    const forkId = await t.mutation(internal.projects.forkInternal, {
      sourceProjectId: "pub",
      userId: "forker", // the backend's authenticated user
      newSessionId: "s-new",
      newProjectDir: "/tmp/new",
    });
    expect(forkId).toBeTruthy();
    // The fork belongs to the forker.
    const mine = await asUser(t, "forker").query(api.projects.listByUser, {});
    expect(mine.some((p: any) => p.forkedFrom)).toBe(true);
  });

  it("listByUser returns only the caller's projects, ignoring the arg", async () => {
    const t = ct();
    await t.mutation(api.projects.create, project({ projectId: "a", userId: "alice" }));
    await t.mutation(api.projects.create, project({ projectId: "b", userId: "bob" }));

    // Bob asks for alice's projects — gets his own (none here) instead.
    const asBob = await asUser(t, "bob").query(api.projects.listByUser, { userId: "alice" });
    expect(asBob.every((p: any) => p.userId === "bob")).toBe(true);
    expect(asBob.some((p: any) => p.userId === "alice")).toBe(false);
  });

  it("get returns null to a non-owner even when they know the projectId", async () => {
    const t = ct();
    await t.mutation(api.projects.create, project({ projectId: "secret-read", userId: "victim" }));

    const asAttacker = await asUser(t, "attacker").query(api.projects.get, { projectId: "secret-read" });
    expect(asAttacker).toBeNull();
  });

  it("getByUuid ignores a spoofed viewerUserId without a real token", async () => {
    const t = ct();
    const uuid = "private-uuid";
    await t.mutation(api.projects.create, project({ projectId: "secret-uuid", uuid, userId: "victim" }));

    const leaked = await t.query(api.projects.getByUuid, { uuid, viewerUserId: "victim" });
    expect(leaked).toBeNull();
  });

  it("getByUuid uses the token identity, not a spoofed viewerUserId arg", async () => {
    const t = ct();
    const uuid = "private-uuid-auth";
    await t.mutation(api.projects.create, project({ projectId: "secret-auth", uuid, userId: "victim" }));

    const leaked = await asUser(t, "attacker").query(api.projects.getByUuid, {
      uuid,
      viewerUserId: "victim",
    });
    expect(leaked).toBeNull();
  });
});
