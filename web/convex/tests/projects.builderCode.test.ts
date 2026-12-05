/**
 * The owner's Base builder code is stored on the project and injected into
 * the production build at publish. Convex persists it for the owner only,
 * refuses anything that is not a `bc_…` code, and clears it on request.
 */
import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { internal } from "../_generated/api";
import { modules } from "./test.setup";

const ct = () => convexTest({ schema, modules } as any);

async function seed(t: any, projectId: string, userId: string) {
  await t.mutation(internal.projects.create, {
    projectId, uuid: `uuid-${projectId}`, userId, sessionId: `sess-${projectId}`,
    slug: "p", projectDir: `/srv/projects/${projectId}`, type: "nextjs", visibility: "private",
  });
}

const row = (t: any, projectId: string) => t.query(internal.projects.getInternal, { projectId });

describe("projects.setBuilderCode", () => {
  it("stores a valid code for the owner and clears it when omitted", async () => {
    const t = ct();
    await seed(t, "p1", "owner");

    const set = await t.mutation(internal.projects.setBuilderCode, { projectId: "p1", userId: "owner", builderCode: "bc_Abc123xyz" });
    expect(set).toEqual({ builderCode: "bc_Abc123xyz" });
    expect((await row(t, "p1")).builderCode).toBe("bc_Abc123xyz");

    const cleared = await t.mutation(internal.projects.setBuilderCode, { projectId: "p1", userId: "owner" });
    expect(cleared).toEqual({ builderCode: null });
    expect((await row(t, "p1")).builderCode).toBeUndefined();
  });

  it("refuses malformed codes without touching the stored value", async () => {
    const t = ct();
    await seed(t, "p1", "owner");
    await t.mutation(internal.projects.setBuilderCode, { projectId: "p1", userId: "owner", builderCode: "bc_keepme1" });

    for (const bad of ["bc_abc12", "BC_abc123", "abc123456", "bc_abc-1234", "bc_ abc123", `bc_${"a".repeat(90)}`]) {
      await expect(t.mutation(internal.projects.setBuilderCode, { projectId: "p1", userId: "owner", builderCode: bad }))
        .rejects.toThrow(/bc_/);
    }
    expect((await row(t, "p1")).builderCode).toBe("bc_keepme1");
  });

  it("refuses a non-owner and an unknown project", async () => {
    const t = ct();
    await seed(t, "p1", "owner");

    await expect(t.mutation(internal.projects.setBuilderCode, { projectId: "p1", userId: "stranger", builderCode: "bc_abc123" }))
      .rejects.toThrow(/owner/);
    expect((await row(t, "p1")).builderCode).toBeUndefined();

    await expect(t.mutation(internal.projects.setBuilderCode, { projectId: "missing", userId: "owner", builderCode: "bc_abc123" }))
      .rejects.toThrow(/not found/);
  });
});
