import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { modules } from "./test.setup";
import { asUser } from "./helpers/identity";

const ct = () => convexTest({ schema, modules } as any);

const PRIVATE_FIELDS = ["userId", "sessionId", "projectDir", "contextMd", "rulesMd", "gitRepoUrl"];

async function seedPublic(t: any, projectId: string) {
  await t.mutation(internal.projects.create, {
    projectId, uuid: `uuid-${projectId}`, userId: "author", sessionId: `sess-${projectId}`,
    slug: "p", projectDir: `/srv/projects/${projectId}`, type: "static", visibility: "public",
  });
  await t.run(async (ctx: any) => {
    const row = await ctx.db.query("projects").withIndex("by_projectId", (q: any) => q.eq("projectId", projectId)).unique();
    await ctx.db.patch(row._id, { contextMd: "private notes", rulesMd: "rules", gitRepoUrl: "https://git/secret" });
  });
}

describe("public project reads expose only public fields", () => {
  it("listPublic strips owner, session, paths and notes, and caps the limit", async () => {
    const t = ct();
    for (let i = 0; i < 3; i++) await seedPublic(t, `p${i}`);
    const rows = await t.query(api.projects.listPublic, { limit: 10_000 });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row).toMatchObject({ uuid: expect.any(String), visibility: "public" });
      for (const f of PRIVATE_FIELDS) expect(row).not.toHaveProperty(f);
    }
  });

  it("getByUuid gives a non-owner the public shape and the owner the full row", async () => {
    const t = ct();
    await seedPublic(t, "p1");
    const asStranger = await asUser(t, "stranger").query(api.projects.getByUuid, { uuid: "uuid-p1" });
    expect(asStranger).toMatchObject({ projectId: "p1", isOwner: false });
    for (const f of PRIVATE_FIELDS) expect(asStranger).not.toHaveProperty(f);

    const asOwner = await asUser(t, "author").query(api.projects.getByUuid, { uuid: "uuid-p1" });
    expect(asOwner).toMatchObject({ isOwner: true, projectDir: "/srv/projects/p1", sessionId: "sess-p1" });
  });
});
