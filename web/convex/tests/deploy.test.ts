import { testAnon, testAs } from "./auth.helpers";
import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";

describe("deploy — connections", () => {
  it("upsertConnection inserts a new row", async () => {
    const t = testAs("u1");
    const id = await t.mutation(internal.deploy.upsertConnection as any, {
      userId: "u1",
      provider: "vercel",
      accessToken: "ciphertext-1",
    });
    expect(id).toBeDefined();
    const row = await t.query(internal.deploy.getConnection, { userId: "u1", provider: "vercel" });
    expect(row?.accessToken).toBe("ciphertext-1");
  });

  it("upsertConnection dedupes per (userId, provider) — second call rotates the token", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.upsertConnection as any, {
      userId: "u1", provider: "vercel", accessToken: "old",
    });
    await t.mutation(internal.deploy.upsertConnection as any, {
      userId: "u1", provider: "vercel", accessToken: "new",
    });
    const row = await t.query(internal.deploy.getConnection, { userId: "u1", provider: "vercel" });
    expect(row?.accessToken).toBe("new");
  });

  it("upsertConnection keeps separate rows per provider", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.upsertConnection as any, {
      userId: "u1", provider: "vercel", accessToken: "v",
    });
    await t.mutation(internal.deploy.upsertConnection as any, {
      userId: "u1", provider: "netlify", accessToken: "n",
    });
    const list = await t.query(api.deploy.listConnections, {});
    expect(list.length).toBe(2);
    const providers = list.map((c) => c.provider).sort();
    expect(providers).toEqual(["netlify", "vercel"]);
  });

  it("listConnections never returns the raw access token", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.upsertConnection as any, {
      userId: "u1", provider: "vercel", accessToken: "secret",
    });
    const list = await t.query(api.deploy.listConnections, {});
    expect((list[0] as any).accessToken).toBeUndefined();
  });

  it("listConnections is token-bound and cannot read another user's providers", async () => {
    const base = testAnon();
    const asAlice = base.withIdentity({ subject: "alice" });
    const asBob = base.withIdentity({ subject: "bob" });
    await asAlice.mutation(internal.deploy.upsertConnection as any, {
      userId: "alice", provider: "vercel", accessToken: "alice-secret",
    });
    await asBob.mutation(internal.deploy.upsertConnection as any, {
      userId: "bob", provider: "netlify", accessToken: "bob-secret",
    });

    expect(await asAlice.query(api.deploy.listConnections, {})).toEqual([
      expect.objectContaining({ provider: "vercel" }),
    ]);
    expect(await asBob.query(api.deploy.listConnections, {})).toEqual([
      expect.objectContaining({ provider: "netlify" }),
    ]);
  });

  it("listConnections rejects anonymous callers", async () => {
    await expect(testAnon().query(api.deploy.listConnections, {})).rejects.toThrow(/Unauthenticated/i);
  });
});

describe("deploy — deployment history", () => {
  it("recordDeployment inserts with status:pending and returns the row id", async () => {
    const t = testAs("u1");
    const id = await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "vercel", deployId: "dep_1",
    });
    expect(id).toBeDefined();
    const list = await t.query(internal.deploy.listDeployments, { projectId: "p1" });
    expect(list[0].status).toBe("pending");
    expect(list[0].deployId).toBe("dep_1");
  });

  it("updateDeploymentStatus patches the row to ready with url and completedAt", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "vercel", deployId: "dep_2",
    });
    await t.mutation(internal.deploy.updateDeploymentStatus as any, {
      deployId: "dep_2", status: "ready", url: "https://demo.vercel.app",
    });
    const list = await t.query(internal.deploy.listDeployments, { projectId: "p1" });
    expect(list[0].status).toBe("ready");
    expect(list[0].url).toBe("https://demo.vercel.app");
    expect(list[0].completedAt).toBeDefined();
  });

  it("updateDeploymentStatus no-ops silently when the row is gone", async () => {
    const t = testAs("u1");
    const result = await t.mutation(internal.deploy.updateDeploymentStatus as any, {
      deployId: "missing", status: "error", error: "project deleted",
    });
    expect(result).toBeNull();
  });

  it("getDeploymentByDeployId returns ownership fields for an existing row", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "vercel", deployId: "dep_owned",
    });
    const row = await t.query(internal.deploy.getDeploymentByDeployId, { deployId: "dep_owned" });
    expect(row).toMatchObject({ userId: "u1", projectId: "p1", provider: "vercel", deployId: "dep_owned", status: "pending" });
  });

  it("recordDeployment stores a finished Codebase publish with its artifact", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "codebase", deployId: "cb-p1-1",
      status: "ready", url: "https://p1.codebase.guru", cdnPrefix: "sites/p1/cb-p1-1",
      fileCount: 12, totalBytes: 4096,
    });
    const row = await t.query(internal.deploy.getDeploymentByDeployId, { deployId: "cb-p1-1" });
    expect(row).toMatchObject({
      status: "ready", url: "https://p1.codebase.guru", cdnPrefix: "sites/p1/cb-p1-1", fileCount: 12, totalBytes: 4096,
    });
    expect(row.completedAt).toBeGreaterThan(0);
  });

  it("finishes a building Codebase publish with its artifact and result detail", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "codebase", deployId: "cb-p1-2", status: "building",
    });
    const building = await t.query(internal.deploy.getDeploymentByDeployId, { deployId: "cb-p1-2" });
    expect(building).toMatchObject({ status: "building" });
    expect(building!.completedAt).toBeUndefined();

    await t.mutation(internal.deploy.updateDeploymentStatus as any, {
      deployId: "cb-p1-2", status: "ready", url: "https://p1.codebase.guru",
      cdnPrefix: "sites/p1/cb-p1-2", fileCount: 3, totalBytes: 900, detail: '{"listing":{"name":"App"}}',
    });
    const row = await t.query(internal.deploy.getDeploymentByDeployId, { deployId: "cb-p1-2" });
    expect(row).toMatchObject({
      status: "ready", cdnPrefix: "sites/p1/cb-p1-2", fileCount: 3, totalBytes: 900, detail: '{"listing":{"name":"App"}}',
    });
    expect(row!.completedAt).toBeGreaterThan(0);
  });

  it("records a failure code and skips a guarded update once the row has moved on", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "codebase", deployId: "cb-p1-3", status: "building",
    });
    await t.mutation(internal.deploy.updateDeploymentStatus as any, {
      deployId: "cb-p1-3", status: "ready", url: "https://p1.codebase.guru",
    });
    const skipped = await t.mutation(internal.deploy.updateDeploymentStatus as any, {
      deployId: "cb-p1-3", status: "error", errorCode: "interrupted", error: "stopped", expectStatus: "building",
    });
    expect(skipped).toBeNull();
    expect(await t.query(internal.deploy.getDeploymentByDeployId, { deployId: "cb-p1-3" }))
      .toMatchObject({ status: "ready" });

    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "codebase", deployId: "cb-p1-4", status: "building",
    });
    await t.mutation(internal.deploy.updateDeploymentStatus as any, {
      deployId: "cb-p1-4", status: "error", errorCode: "BUILD_FAILED", error: "The production build failed.", expectStatus: "building",
    });
    expect(await t.query(internal.deploy.getDeploymentByDeployId, { deployId: "cb-p1-4" }))
      .toMatchObject({ status: "error", errorCode: "BUILD_FAILED", error: "The production build failed." });
  });

  it("listDeployments marks the newest codebase deploy serving the auto domain as live", async () => {
    const t = testAs("u1");
    const record = (deployId: string, cdnPrefix: string, extra: Record<string, unknown> = {}) =>
      t.mutation(internal.deploy.recordDeployment as any, {
        projectId: "p1", userId: "u1", provider: "codebase", deployId, status: "ready", cdnPrefix, ...extra,
      });
    await record("cb-1", "sites/p1/cb-1");
    await record("cb-2", "sites/p1/cb-2");
    await record("cb-3", "sites/p1/cb-1", { rolledBackFrom: "cb-1" });
    await t.mutation(internal.projectDomains.registerAuto, {
      projectId: "p1", userId: "u1", hostname: "p1.codebase.guru", cdnPrefix: "sites/p1/cb-1",
    });

    const list = await t.query(internal.deploy.listDeployments, { projectId: "p1" });
    expect(list.map((r: any) => [r.deployId, r.live])).toEqual([["cb-3", true], ["cb-2", false], ["cb-1", false]]);
    expect(list[0].rolledBackFrom).toBe("cb-1");
  });

  it("getDeploymentByDeployId returns null for an unknown deployId", async () => {
    const t = testAs("u1");
    const row = await t.query(internal.deploy.getDeploymentByDeployId, { deployId: "missing" });
    expect(row).toBeNull();
  });

  it("listDeployments returns most-recent-first and respects limit", async () => {
    const t = testAs("u1");
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "vercel", deployId: "dep_a",
    });
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "netlify", deployId: "dep_b",
    });
    await t.mutation(internal.deploy.recordDeployment as any, {
      projectId: "p1", userId: "u1", provider: "vercel", deployId: "dep_c",
    });
    const list = await t.query(internal.deploy.listDeployments, { projectId: "p1", limit: 2 });
    expect(list.length).toBe(2);
    // Most recent first — dep_c was inserted last.
    expect(list[0].deployId).toBe("dep_c");
  });
});

describe("deploy — authenticated client history", () => {
  async function fixture(visibility: "public" | "private" = "private") {
    const base = testAnon();
    const alice = base.withIdentity({ subject: "alice" });
    const bob = base.withIdentity({ subject: "bob" });
    await alice.mutation(internal.projects.create, {
      projectId: "p1", uuid: "project-uuid", userId: "alice", sessionId: "s1",
      slug: "test-project", projectDir: "/test/p1", type: "static", visibility,
    });
    for (let i = 0; i < 3; i++) {
      await alice.mutation(internal.deploy.recordDeployment, {
        projectId: "p1", userId: "alice", provider: "codebase", deployId: `dep_${i}`,
        providerSiteId: "server-only-site-id",
      });
    }
    return { base, alice, bob };
  }

  it("returns only display fields, most recent first, with the requested bound", async () => {
    const { alice } = await fixture();
    await alice.mutation(internal.deploy.updateDeploymentStatus, {
      deployId: "dep_2", status: "ready", url: "https://p1.codebase.guru",
    });
    const rows = await alice.query(api.deploy.listMyDeployments, { projectId: "p1", limit: 2 });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ status: "ready", url: "https://p1.codebase.guru" });
    expect(Object.keys(rows[0]).sort()).toEqual([
      "_id", "completedAt", "createdAt", "deployId", "live", "provider", "status", "url",
    ]);
  });

  it("shows the failure code of a failed publish but not its detail", async () => {
    const { alice } = await fixture();
    await alice.mutation(internal.deploy.updateDeploymentStatus, {
      deployId: "dep_2", status: "error", error: "The production build failed.", errorCode: "BUILD_FAILED", detail: '{"buildError":"x"}',
    });
    const [row] = await alice.query(api.deploy.listMyDeployments, { projectId: "p1", limit: 1 });
    expect(row).toMatchObject({ status: "error", errorCode: "BUILD_FAILED" });
    expect(row).not.toHaveProperty("detail");
  });

  it("shows a Codebase publish left building past the stale window as interrupted", async () => {
    const { alice, base } = await fixture();
    await base.run(async (ctx) => {
      const rows = await ctx.db.query("deployments").collect();
      const old = Date.now() - 2 * 60 * 60 * 1000;
      await ctx.db.patch(rows[0]._id, { status: "building", createdAt: old - 2 });
      await ctx.db.patch(rows[1]._id, { status: "building", createdAt: old - 1 });
      await ctx.db.patch(rows[2]._id, { status: "building" });
    });
    const rows = await alice.query(api.deploy.listMyDeployments, { projectId: "p1" });
    expect(rows[0]).toMatchObject({ deployId: "dep_2", status: "building" });
    expect(rows[1]).toMatchObject({ status: "error", errorCode: "interrupted" });
    expect(rows[2]).toMatchObject({ status: "error", errorCode: "interrupted" });
  });

  it.each(["private", "public"] as const)("does not reveal a %s project's history to another account", async (visibility) => {
    const { bob } = await fixture(visibility);
    expect(await bob.query(api.deploy.listMyDeployments, { projectId: "p1" })).toEqual([]);
  });

  it("rejects anonymous callers", async () => {
    const { base } = await fixture();
    await expect(base.query(api.deploy.listMyDeployments, { projectId: "p1" })).rejects.toThrow(/Unauthenticated/i);
  });

  it("does not reveal a former owner's records after a transfer", async () => {
    const { alice, bob, base } = await fixture();
    await base.run(async (ctx) => {
      const project = await ctx.db.query("projects").first();
      await ctx.db.patch(project!._id, { userId: "bob" });
    });
    expect(await alice.query(api.deploy.listMyDeployments, { projectId: "p1" })).toEqual([]);
    expect(await bob.query(api.deploy.listMyDeployments, { projectId: "p1" })).toEqual([]);
  });

  it.each([0, -1, 1.5, 51])("rejects an invalid history limit %s", async (limit) => {
    const { alice } = await fixture();
    await expect(alice.query(api.deploy.listMyDeployments, { projectId: "p1", limit })).rejects.toThrow(/limit must be/);
  });

  it("returns no history for a missing project", async () => {
    const { alice } = await fixture();
    expect(await alice.query(api.deploy.listMyDeployments, { projectId: "missing" })).toEqual([]);
  });
});
