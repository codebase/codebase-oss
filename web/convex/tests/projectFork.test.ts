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

describe("project fork", () => {
  it("the public fork mutation is disabled with a clear error", async () => {
    const t = ct();
    await t.mutation(internal.projects.create, project({ projectId: "pub", userId: "author", visibility: "public" }));
    await expect(
      asUser(t, "forker").mutation(api.projects.fork, { sourceProjectId: "pub" }),
    ).rejects.toThrow(/fork.*gallery/i);
  });

  it("the backend fork gets its own session and directory, so the source stays readable", async () => {
    const t = ct();
    await t.mutation(internal.projects.create, project({
      projectId: "pub", userId: "author", visibility: "public", sessionId: "sess-src", projectDir: "/data/src",
    }));

    const forkId = await t.mutation(internal.projects.forkInternal, {
      sourceProjectId: "pub", userId: "forker", newSessionId: "sess-new", newProjectDir: "/data/new",
    });

    const fork = await t.run(async (ctx) => ctx.db.get(forkId));
    expect(fork).toMatchObject({ userId: "forker", sessionId: "sess-new", projectDir: "/data/new", forkedFrom: expect.any(String) });
    // Source session lookup stays unique (it used to throw once a fork shared it).
    const src = await t.query(internal.projects.getBySessionInternal, { sessionId: "sess-src" });
    expect(src!.projectId).toBe("pub");
  });

  it("refuses a fork that reuses the source's session or directory", async () => {
    const t = ct();
    await t.mutation(internal.projects.create, project({
      projectId: "pub", userId: "author", visibility: "public", sessionId: "sess-src", projectDir: "/data/src",
    }));
    await expect(t.mutation(internal.projects.forkInternal, {
      sourceProjectId: "pub", userId: "forker", newSessionId: "sess-src", newProjectDir: "/data/new",
    })).rejects.toThrow(/session/);
    await expect(t.mutation(internal.projects.forkInternal, {
      sourceProjectId: "pub", userId: "forker", newSessionId: "sess-x", newProjectDir: "/data/src",
    })).rejects.toThrow(/directory/);
  });

  it("refuses to fork someone else's private project", async () => {
    const t = ct();
    await t.mutation(internal.projects.create, project({ projectId: "secret", userId: "victim" }));
    await expect(t.mutation(internal.projects.forkInternal, {
      sourceProjectId: "secret", userId: "attacker", newSessionId: "s2", newProjectDir: "/d2",
    })).rejects.toThrow(/private/);
  });

  it("counts the fork against the active-project cap", async () => {
    const t = ct();
    await t.mutation(internal.projects.create, project({ projectId: "pub", userId: "author", visibility: "public" }));
    // Free plan cap is 1 active project; the forker already has one.
    await t.mutation(internal.projects.create, project({ projectId: "mine", userId: "forker" }));
    await expect(t.mutation(internal.projects.forkInternal, {
      sourceProjectId: "pub", userId: "forker", newSessionId: "s3", newProjectDir: "/d3",
    })).rejects.toThrow(/cap/);
  });
});
