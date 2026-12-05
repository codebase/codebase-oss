/**
 * The Farcaster account association is the one piece of a published Base
 * app's domain manifest the platform cannot produce: the owner signs it with
 * their own Farcaster account. Convex only persists it for the owner and
 * clears it on request; validation of the parts happens in the backend.
 */
import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { internal } from "../_generated/api";
import { modules } from "./test.setup";

const ct = () => convexTest({ schema, modules } as any);

const ASSOCIATION = { header: "eyJmaWQiOjF9", payload: "eyJkb21haW4iOiJwMS5jb2RlYmFzZS5ndXJ1In0", signature: "c2ln" };

async function seed(t: any, projectId: string, userId: string) {
  await t.mutation(internal.projects.create, {
    projectId, uuid: `uuid-${projectId}`, userId, sessionId: `sess-${projectId}`,
    slug: "p", projectDir: `/srv/projects/${projectId}`, type: "nextjs", visibility: "private",
  });
}

const row = (t: any, projectId: string) => t.query(internal.projects.getInternal, { projectId });

describe("projects.setFarcasterAccountAssociation", () => {
  it("stores the association for the owner and clears it when omitted", async () => {
    const t = ct();
    await seed(t, "p1", "owner");

    const signed = await t.mutation(internal.projects.setFarcasterAccountAssociation, {
      projectId: "p1", userId: "owner", association: ASSOCIATION,
    });
    expect(signed).toEqual({ signed: true });
    expect((await row(t, "p1")).farcasterAccountAssociation).toEqual(ASSOCIATION);

    const cleared = await t.mutation(internal.projects.setFarcasterAccountAssociation, {
      projectId: "p1", userId: "owner",
    });
    expect(cleared).toEqual({ signed: false });
    expect((await row(t, "p1")).farcasterAccountAssociation).toBeUndefined();
  });

  it("refuses a non-owner and an unknown project", async () => {
    const t = ct();
    await seed(t, "p1", "owner");

    await expect(t.mutation(internal.projects.setFarcasterAccountAssociation, {
      projectId: "p1", userId: "stranger", association: ASSOCIATION,
    })).rejects.toThrow(/owner/);
    expect((await row(t, "p1")).farcasterAccountAssociation).toBeUndefined();

    await expect(t.mutation(internal.projects.setFarcasterAccountAssociation, {
      projectId: "missing", userId: "owner", association: ASSOCIATION,
    })).rejects.toThrow(/not found/);
  });
});
