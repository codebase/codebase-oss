import { testAs, testAnon } from "./auth.helpers";
import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";

const PUBLISH_ARGS = {
  projectId: "proj-1",
  userId: "u1",
  title: "My App",
  description: "A test app",
  originalPrompt: "build me an app",
  tags: ["react", "ai"],
  sourceProjectDir: "/tmp/proj-1",
  snapshotDir: "/tmp/snap-1",
};

describe("gallery", () => {
  it("publish creates a new published project", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    const project = await t.query(api.gallery.get, { projectId: "proj-1" });
    expect(project).toMatchObject({
      projectId: "proj-1",
      title: "My App",
      isPublished: true,
      viewCount: 0,
      forkCount: 0,
    });
  });

  it("publish re-publishes existing project (updates metadata)", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await t.mutation(internal.gallery.unpublish, { projectId: "proj-1", userId: "u1" });
    await t.mutation(internal.gallery.publish, {
      ...PUBLISH_ARGS,
      title: "Updated Title",
      tags: ["vue"],
    });
    const project = await t.query(api.gallery.get, { projectId: "proj-1" });
    expect(project!.title).toBe("Updated Title");
    expect(project!.tags).toEqual(["vue"]);
    expect(project!.isPublished).toBe(true);
  });

  it("unpublish removes the project from public reads", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await t.mutation(internal.gallery.unpublish, { projectId: "proj-1", userId: "u1" });
    const project = await t.query(api.gallery.get, { projectId: "proj-1" });
    expect(project).toBeNull();
    const [stored] = await t.query(internal.gallery.listAll, {});
    expect(stored!.isPublished).toBe(false);
    expect(stored!.unpublishedAt).toBeDefined();
  });

  it("list returns only published projects", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await t.mutation(internal.gallery.publish, {
      ...PUBLISH_ARGS,
      projectId: "proj-2",
      title: "Hidden",
    });
    await t.mutation(internal.gallery.unpublish, { projectId: "proj-2", userId: "u1" });
    const list = await t.query(api.gallery.list, {});
    expect(list.length).toBe(1);
    expect(list[0]!.projectId).toBe("proj-1");
  });

  it("unpublish rejects cross-tenant caller", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await expect(
      t.mutation(internal.gallery.unpublish, { projectId: "proj-1", userId: "u2" }),
    ).rejects.toThrow(/publisher/i);
  });

  it("publish rejects re-publish from non-owner", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await expect(
      t.mutation(internal.gallery.publish, { ...PUBLISH_ARGS, userId: "u2" }),
    ).rejects.toThrow(/publisher/i);
  });

  it("list filters by tag (case-insensitive)", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await t.mutation(internal.gallery.publish, {
      ...PUBLISH_ARGS,
      projectId: "proj-2",
      tags: ["vue"],
    });
    const list = await t.query(api.gallery.list, { tag: "REACT" });
    expect(list.length).toBe(1);
    expect(list[0]!.projectId).toBe("proj-1");
  });

  it("list filters by search term", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await t.mutation(internal.gallery.publish, {
      ...PUBLISH_ARGS,
      projectId: "proj-2",
      title: "Todo List",
      description: "A todo app",
    });
    const list = await t.query(api.gallery.list, { search: "todo" });
    expect(list.length).toBe(1);
    expect(list[0]!.projectId).toBe("proj-2");
  });

  it("incrementViewCount and incrementForkCount work atomically", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await t.mutation(internal.gallery.incrementViewCount, { projectId: "proj-1" });
    await t.mutation(internal.gallery.incrementViewCount, { projectId: "proj-1" });
    await t.mutation(internal.gallery.incrementForkCount, { projectId: "proj-1" });
    const project = await t.query(api.gallery.get, { projectId: "proj-1" });
    expect(project!.viewCount).toBe(2);
    expect(project!.forkCount).toBe(1);
  });

  it("getPublishStatus returns isPublished false for unknown project", async () => {
    const t = testAnon();
    const status = await t.query(api.gallery.getPublishStatus, { projectId: "nope" });
    expect(status.isPublished).toBe(false);
  });

  it("getPublishStatus returns metrics for published project", async () => {
    const t = testAs("u1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);
    await t.mutation(internal.gallery.incrementViewCount, { projectId: "proj-1" });
    const status = await t.query(api.gallery.getPublishStatus, { projectId: "proj-1" });
    expect(status.isPublished).toBe(true);
    expect(status.viewCount).toBe(1);
  });
});
