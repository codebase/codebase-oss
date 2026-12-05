import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import { testAs } from "./auth.helpers";

/** Seed the caller's `users` row so the identity guard can resolve them. */
async function seedUser(t: ReturnType<typeof testAs>, externalId: string) {
  await t.mutation(api.users.getOrCreate, {
    externalId,
    name: `User ${externalId}`,
  });
}

describe("favorites", () => {
  it("add creates a favorite and list returns it", async () => {
    const t = testAs("u1");
    await seedUser(t, "u1");
    await t.mutation(api.favorites.add, {
      userId: "u1",
      targetType: "project",
      targetId: "p1",
      label: "My Project",
    });
    const list = await t.query(api.favorites.list, { userId: "u1" });
    expect(list.length).toBe(1);
    expect(list[0]!.targetId).toBe("p1");
    expect(list[0]!.label).toBe("My Project");
  });

  it("add deduplicates by userId+targetId", async () => {
    const t = testAs("u1");
    await seedUser(t, "u1");
    await t.mutation(api.favorites.add, {
      userId: "u1",
      targetType: "project",
      targetId: "p1",
      label: "My Project",
    });
    await t.mutation(api.favorites.add, {
      userId: "u1",
      targetType: "project",
      targetId: "p1",
      label: "Duplicate",
    });
    const list = await t.query(api.favorites.list, { userId: "u1" });
    expect(list.length).toBe(1);
  });

  it("remove deletes a favorite", async () => {
    const t = testAs("u1");
    await seedUser(t, "u1");
    await t.mutation(api.favorites.add, {
      userId: "u1",
      targetType: "project",
      targetId: "p1",
      label: "To Remove",
    });
    await t.mutation(api.favorites.remove, { userId: "u1", targetId: "p1" });
    const list = await t.query(api.favorites.list, { userId: "u1" });
    expect(list.length).toBe(0);
  });

  it("isFavorited returns true/false correctly", async () => {
    const t = testAs("u1");
    await seedUser(t, "u1");
    expect(await t.query(api.favorites.isFavorited, { userId: "u1", targetId: "p1" })).toBe(false);
    await t.mutation(api.favorites.add, {
      userId: "u1",
      targetType: "project",
      targetId: "p1",
      label: "Test",
    });
    expect(await t.query(api.favorites.isFavorited, { userId: "u1", targetId: "p1" })).toBe(true);
  });

  it("different users have separate favorites", async () => {
    const base = convexTest({ schema } as any);
    const asU1 = base.withIdentity({ subject: "u1" });
    const asU2 = base.withIdentity({ subject: "u2" });
    await seedUser(asU1, "u1");
    await seedUser(asU2, "u2");

    await asU1.mutation(api.favorites.add, { userId: "u1", targetType: "project", targetId: "p1", label: "A" });
    await asU2.mutation(api.favorites.add, { userId: "u2", targetType: "project", targetId: "p2", label: "B" });

    expect((await asU1.query(api.favorites.list, { userId: "u1" })).length).toBe(1);
    expect((await asU2.query(api.favorites.list, { userId: "u2" })).length).toBe(1);
  });

  it("rejects a cross-tenant list: the caller cannot name another user", async () => {
    const base = convexTest({ schema } as any);
    const asU1 = base.withIdentity({ subject: "u1" });
    const asU2 = base.withIdentity({ subject: "u2" });
    await seedUser(asU1, "u1");
    await seedUser(asU2, "u2");
    await asU2.mutation(api.favorites.add, { userId: "u2", targetType: "project", targetId: "p2", label: "B" });

    await expect(
      asU1.query(api.favorites.list, { userId: "u2" }),
    ).rejects.toThrow(/does not match the supplied user id/);
  });

  it("rejects an unauthenticated list", async () => {
    const base = convexTest({ schema } as any);
    await expect(
      base.query(api.favorites.list, { userId: "u1" }),
    ).rejects.toThrow(/Unauthenticated/);
  });
});
