import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { modules } from "./test.setup";
import { asUser } from "./helpers/identity";

describe("projects", () => {
  // ─── Helpers ──────────────────────────────────────────────────────
  const ct = () => convexTest({ schema, modules } as any);
  const makeProject = (overrides: Partial<{
    projectId: string;
    uuid: string;
    userId: string;
    sessionId: string;
    slug: string;
    name: string;
    projectDir: string;
    type: string;
    visibility: "private" | "public";
    originalPrompt: string;
  }> = {}) => ({
    projectId: overrides.projectId ?? `proj-${Date.now()}`,
    uuid: overrides.uuid ?? crypto.randomUUID(),
    userId: overrides.userId ?? "user-1",
    sessionId: overrides.sessionId ?? `sess-${Date.now()}`,
    slug: overrides.slug ?? "test-project",
    name: overrides.name ?? "Test Project",
    projectDir: overrides.projectDir ?? "/tmp/test-project",
    type: overrides.type ?? "static",
    visibility: overrides.visibility ?? "private",
    originalPrompt: overrides.originalPrompt,
  });

  const seedOwnerlessProject = async (t: ReturnType<typeof convexTest>, projectId = "ownerless") => {
    const now = Date.now();
    await t.run(async (ctx: any) => {
      await ctx.db.insert("projects", {
        projectId,
        uuid: `uuid-${projectId}`,
        userId: "",
        sessionId: `sess-${projectId}`,
        slug: `slug-${projectId}`,
        name: "Legacy ownerless project",
        projectDir: `/tmp/${projectId}`,
        type: "static",
        status: "created",
        visibility: "private",
        fileCount: 0,
        buildCount: 0,
        createdAt: now,
        updatedAt: now,
      });
    });
  };

  const getAs = (
    t: ReturnType<typeof convexTest>,
    userId: string,
    projectId: string,
  ) => asUser(t, userId).query(api.projects.get, { projectId });

  // ═══════════════════════════════════════════════════════════════════
  // CRUD Lifecycle
  // ═══════════════════════════════════════════════════════════════════

  it("create inserts project with default status and timestamps", async () => {
    const t = ct();
    const args = makeProject({ projectId: "p1", uuid: "uuid-1" });
    const id = await t.mutation(api.projects.create, args);
    expect(id).toBeDefined();

    const project = await getAs(t, "user-1", "p1");
    expect(project).toBeDefined();
    expect(project!.status).toBe("created");
    expect(project!.fileCount).toBe(0);
    expect(project!.buildCount).toBe(0);
    expect(project!.visibility).toBe("private");
    expect(project!.createdAt).toBeGreaterThan(0);
    expect(project!.updatedAt).toBe(project!.createdAt);
  });

  it("get returns null for nonexistent projectId", async () => {
    const t = ct();
    const result = await getAs(t, "user-1", "nonexistent");
    expect(result).toBeNull();
  });

  it("listByUser returns projects ordered desc", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", userId: "u1", slug: "first" }));
    await t.mutation(api.projects.create, makeProject({ projectId: "p2", userId: "u1", slug: "second" }));
    await t.mutation(api.projects.create, makeProject({ projectId: "p3", userId: "u2", slug: "other-user" }));

    const list = await asUser(t, "u1").query(api.projects.listByUser, {});
    expect(list.length).toBe(2);
    // Most recent first
    expect(list[0]!.projectId).toBe("p2");
    expect(list[1]!.projectId).toBe("p1");
  });

  it("listByUser respects limit", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", userId: "u1", slug: "a" }));
    await t.mutation(api.projects.create, makeProject({ projectId: "p2", userId: "u1", slug: "b" }));
    await t.mutation(api.projects.create, makeProject({ projectId: "p3", userId: "u1", slug: "c" }));

    const list = await asUser(t, "u1").query(api.projects.listByUser, { limit: 2 });
    expect(list.length).toBe(2);
  });

  it("update patches fields and refreshes updatedAt", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", slug: "orig" }));

    const before = await getAs(t, "user-1", "p1");
    await t.mutation(internal.projects.update, {
      projectId: "p1",
      userId: "user-1",
      name: "Updated Name",
      status: "building",
      fileCount: 5,
    });

    const after = await getAs(t, "user-1", "p1");
    expect(after!.name).toBe("Updated Name");
    expect(after!.status).toBe("building");
    expect(after!.fileCount).toBe(5);
    expect(after!.updatedAt).toBeGreaterThanOrEqual(before!.updatedAt);
  });

  it("updateStatus transitions status correctly", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", slug: "s" }));

    await t.mutation(internal.projects.updateStatus, { projectId: "p1", status: "building", userId: "user-1" });
    let p = await getAs(t, "user-1", "p1");
    expect(p!.status).toBe("building");

    await t.mutation(internal.projects.updateStatus, { projectId: "p1", status: "completed", userId: "user-1" });
    p = await getAs(t, "user-1", "p1");
    expect(p!.status).toBe("completed");
  });

  it("remove deletes project", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", slug: "del" }));

    await t.mutation(internal.projects.remove, { projectId: "p1", userId: "user-1" });
    const result = await getAs(t, "user-1", "p1");
    expect(result).toBeNull();
  });

  it("remove is idempotent for nonexistent project", async () => {
    const t = ct();
    // Should not throw
    await t.mutation(internal.projects.remove, { projectId: "nonexistent" });
  });

  // ═══════════════════════════════════════════════════════════════════
  // Visibility & Access Control
  // ═══════════════════════════════════════════════════════════════════

  it("getByUuid returns public project to anyone", async () => {
    const t = ct();
    const uuid = "pub-uuid";
    await t.mutation(api.projects.create, makeProject({
      projectId: "p1", uuid, userId: "owner", slug: "pub", visibility: "public",
    }));

    const result = await t.query(api.projects.getByUuid, { uuid });
    expect(result).toBeDefined();
    expect(result!.isOwner).toBe(false);
  });

  it("getByUuid returns private project only to owner", async () => {
    const t = ct();
    const uuid = "priv-uuid";
    await t.mutation(api.projects.create, makeProject({
      projectId: "p1", uuid, userId: "owner", slug: "priv", visibility: "private",
    }));

    // Non-owner sees null
    const stranger = await t.query(api.projects.getByUuid, { uuid });
    expect(stranger).toBeNull();

    // Owner sees project
    const owner = await asUser(t, "owner").query(api.projects.getByUuid, { uuid });
    expect(owner).toBeDefined();
    expect(owner!.isOwner).toBe(true);
  });

  it("setVisibility toggles visibility for owner", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({
      projectId: "p1", uuid: "vis-uuid", userId: "owner", slug: "vis",
    }));

    await asUser(t, "owner").mutation(api.projects.setVisibility, {
      projectId: "p1", visibility: "public",
    });
    const p = await getAs(t, "owner", "p1");
    expect(p!.visibility).toBe("public");
  });

  it("ownership is enforced even when userId is omitted (code-73zu)", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", userId: "owner", slug: "o" }));

    await expect(
      t.mutation(internal.projects.rename, { projectId: "p1", name: "Hijack" })
    ).rejects.toThrow("Only the project owner");
    await expect(
      t.mutation(internal.projects.remove, { projectId: "p1" })
    ).rejects.toThrow("Only the project owner");
    await expect(
      t.mutation(internal.projects.move, { projectId: "p1", folderId: "f1" })
    ).rejects.toThrow("Only the project owner");
  });

  it("ownership rejects a mismatched userId", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", userId: "owner", slug: "o2" }));

    await expect(
      t.mutation(internal.projects.rename, { projectId: "p1", name: "Hijack", userId: "attacker" })
    ).rejects.toThrow("Only the project owner");
  });

  it("setVisibility rejects non-owner", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({
      projectId: "p1", userId: "owner", slug: "vis",
    }));

    await expect(
      asUser(t, "hacker").mutation(api.projects.setVisibility, {
        projectId: "p1", visibility: "public",
      })
    ).rejects.toThrow("Only the project owner");
  });

  it("fails closed for ownerless rows across project-owner mutations (code-ettm)", async () => {
    const t = ct();
    await seedOwnerlessProject(t);

    const ownerlessMutations = [
      () => t.mutation(internal.projects.updateStatus, { projectId: "ownerless", status: "building", userId: "attacker" }),
      () => t.mutation(internal.projects.update, { projectId: "ownerless", userId: "attacker", name: "Hijack" }),
      () => t.mutation(internal.projects.rename, { projectId: "ownerless", name: "Hijack", userId: "attacker" }),
      () => t.mutation(internal.projects.move, { projectId: "ownerless", folderId: "f1", userId: "attacker" }),
      () => t.mutation(internal.projects.updateGitRepo, {
        projectId: "ownerless",
        userId: "attacker",
        gitRepoUrl: "https://example.com/repo.git",
      }),
      () => t.mutation(internal.projects.updateGitSyncStatus, {
        projectId: "ownerless",
        userId: "attacker",
        status: "success",
      }),
      () => t.mutation(internal.projects.setTemplate, { projectId: "ownerless", userId: "attacker", isTemplate: true }),
      () => t.mutation(internal.projects.updateContext, { projectId: "ownerless", userId: "attacker", contextMd: "pwned" }),
      () => t.mutation(internal.projects.remove, { projectId: "ownerless", userId: "attacker" }),
    ];

    for (const run of ownerlessMutations) {
      await expect(run()).rejects.toThrow(/Only the project owner/);
    }

    const project = await t.run(async (ctx: any) =>
      ctx.db
        .query("projects")
        .withIndex("by_projectId", (q: any) => q.eq("projectId", "ownerless"))
        .unique()
    );
    expect(project).toBeDefined();
    expect(project!.userId).toBe("");
    expect(project!.status).toBe("created");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Session Linkage
  // ═══════════════════════════════════════════════════════════════════

  it("getBySession returns correct project", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({
      projectId: "p1", sessionId: "sess-abc", slug: "by-sess",
    }));

    // getBySession is the viewer-facing query: a private project is only
    // readable by its owner (makeProject defaults to userId "user-1"), so the
    // read has to carry that identity. Trusted backend callers use
    // getBySessionInternal instead.
    const result = await asUser(t, "user-1").query(api.projects.getBySession, { sessionId: "sess-abc" });
    expect(result).toBeDefined();
    expect(result!.projectId).toBe("p1");
  });

  it("getBySession returns null for unknown session", async () => {
    const t = ct();
    const result = await t.query(api.projects.getBySession, { sessionId: "unknown" });
    expect(result).toBeNull();
  });

  // ═══════════════════════════════════════════════════════════════════
  // Rename & Move
  // ═══════════════════════════════════════════════════════════════════

  it("rename updates display name", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", name: "Original", slug: "r" }));

    await t.mutation(internal.projects.rename, { projectId: "p1", name: "Renamed", userId: "user-1" });
    const p = await getAs(t, "user-1", "p1");
    expect(p!.name).toBe("Renamed");
  });

  it("rename throws for nonexistent project", async () => {
    const t = ct();
    await expect(
      t.mutation(internal.projects.rename, { projectId: "nonexistent", name: "Nope" })
    ).rejects.toThrow("Project not found");
  });

  it("move assigns folderId", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", slug: "mv" }));

    await t.mutation(internal.projects.move, { projectId: "p1", folderId: "folder-123", userId: "user-1" });
    const p = await getAs(t, "user-1", "p1");
    expect(p!.folderId).toBe("folder-123");
  });

  it("move to root clears folderId", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", slug: "mv2" }));
    await t.mutation(internal.projects.move, { projectId: "p1", folderId: "folder-123", userId: "user-1" });
    await t.mutation(internal.projects.move, { projectId: "p1", folderId: undefined, userId: "user-1" });

    const p = await getAs(t, "user-1", "p1");
    expect(p!.folderId).toBeUndefined();
  });

  // ═══════════════════════════════════════════════════════════════════
  // Folder Organization
  // ═══════════════════════════════════════════════════════════════════

  it("listByFolder returns projects in specified folder", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", userId: "u1", slug: "a" }));
    // Move p1 into folder
    await t.mutation(internal.projects.move, { projectId: "p1", folderId: "f1", userId: "u1" });
    await t.mutation(api.projects.create, makeProject({ projectId: "p2", userId: "u1", slug: "b" }));

    const inFolder = await t.query(api.projects.listByFolder, { userId: "u1", folderId: "f1" });
    expect(inFolder.length).toBe(1);
    expect(inFolder[0]!.projectId).toBe("p1");

    const atRoot = await t.query(api.projects.listByFolder, { userId: "u1" });
    expect(atRoot.length).toBe(1);
    expect(atRoot[0]!.projectId).toBe("p2");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Context Updates
  // ═══════════════════════════════════════════════════════════════════

  it("updateContext persists contextMd and rulesMd", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", slug: "ctx" }));

    await t.mutation(internal.projects.updateContext, {
      projectId: "p1",
      userId: "user-1",
      contextMd: "# Context\nThis is a kanban board.",
      rulesMd: "# Rules\nUse TypeScript.",
    });

    const p = await getAs(t, "user-1", "p1");
    expect(p!.contextMd).toBe("# Context\nThis is a kanban board.");
    expect(p!.rulesMd).toBe("# Rules\nUse TypeScript.");
  });

  it("updateContext can update only contextMd", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", slug: "ctx2" }));

    await t.mutation(internal.projects.updateContext, {
      projectId: "p1",
      userId: "user-1",
      contextMd: "Just context",
    });

    const p = await getAs(t, "user-1", "p1");
    expect(p!.contextMd).toBe("Just context");
    expect(p!.rulesMd).toBeUndefined();
  });

  it("updateContext throws for nonexistent project", async () => {
    const t = ct();
    await expect(
      t.mutation(internal.projects.updateContext, { projectId: "nope", contextMd: "x" })
    ).rejects.toThrow("Project not found");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Public Listing
  // ═══════════════════════════════════════════════════════════════════

  it("listPublic returns only public projects", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({
      projectId: "p1", userId: "u1", slug: "priv", visibility: "private",
    }));
    await t.mutation(api.projects.create, makeProject({
      projectId: "p2", userId: "u1", slug: "pub", visibility: "public",
    }));

    const list = await t.query(api.projects.listPublic, {});
    expect(list.length).toBe(1);
    expect(list[0]!.projectId).toBe("p2");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Active Filtering
  // ═══════════════════════════════════════════════════════════════════

  it("listActive returns only created/building projects", async () => {
    const t = ct();
    await t.mutation(api.projects.create, makeProject({ projectId: "p1", userId: "u1", slug: "a" }));
    await t.mutation(api.projects.create, makeProject({ projectId: "p2", userId: "u1", slug: "b" }));
    await t.mutation(internal.projects.updateStatus, { projectId: "p2", status: "completed", userId: "u1" });

    const active = await t.query(api.projects.listActive, { userId: "u1" });
    expect(active.length).toBe(1);
    expect(active[0]!.projectId).toBe("p1");
  });
});
