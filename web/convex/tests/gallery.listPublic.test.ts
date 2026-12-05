import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const ARGS = {
  userId: "owner@example.com",
  title: "App",
  description: "d",
  originalPrompt: "secret prompt",
  tags: ["react"],
  sourceProjectDir: "/srv/projects/owner/app",
  snapshotDir: "/srv/snapshots/app",
};

describe("gallery.list public shape", () => {
  it("returns only public card fields — never server paths or the owner id", async () => {
    const t = testAnon();
    await t.mutation(internal.gallery.publish, { ...ARGS, projectId: "p1" });
    const [card] = await t.query(api.gallery.list, {});
    expect(card).toMatchObject({ projectId: "p1", title: "App", tags: ["react"], viewCount: 0, forkCount: 0 });
    for (const secret of ["sourceProjectDir", "snapshotDir", "userId", "originalPrompt"]) {
      expect(card).not.toHaveProperty(secret);
    }
  });

  it("caps the page size", async () => {
    const t = testAnon();
    for (let i = 0; i < 105; i++) await t.mutation(internal.gallery.publish, { ...ARGS, projectId: `p${i}` });
    expect(await t.query(api.gallery.list, { limit: 10_000 })).toHaveLength(100);
  });
});
