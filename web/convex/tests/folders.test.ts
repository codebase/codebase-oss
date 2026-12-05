import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api } from "../_generated/api";
import { testAs } from "./auth.helpers";
import { asUser } from "./helpers/identity";
import { modules } from "./test.setup";

describe("folders", () => {
  // Seed the users row and return the externalId — folders are owned by the
  // verified token subject (externalId), which is what the browser sends as
  // userId. Returning the Convex doc id here would encode a contract the app
  // never uses and that ownership checks can no longer satisfy.
  async function createUser(t: { mutation: Function }, externalId: string) {
    await t.mutation(api.users.getOrCreate, { externalId, name: `User ${externalId}` });
    return externalId;
  }

  // ═══════════════════════════════════════════════════════════════════
  // CRUD Lifecycle
  // ═══════════════════════════════════════════════════════════════════

  it("create inserts folder with timestamps", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const folderId = await t.mutation(api.folders.create, {
      name: "My Folder",
      userId,
    });
    expect(folderId).toBeDefined();

    const folder = await t.query(api.folders.get, { id: folderId });
    expect(folder).toBeDefined();
    expect(folder!.name).toBe("My Folder");
    expect(folder!.sortOrder).toBe(0);
    expect(folder!.createdAt).toBeGreaterThan(0);
  });

  it("create ignores a client-supplied isSystem flag", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const folderId = await t.mutation(api.folders.create, {
      name: "Drafts",
      userId,
      isSystem: true,
      sortOrder: 1,
    });

    const folder = await t.query(api.folders.get, { id: folderId });
    expect(folder!.isSystem).toBeUndefined();
    expect(folder!.sortOrder).toBe(1);
  });

  it("create rejects a parent folder the caller does not own", async () => {
    const base = convexTest({ schema, modules } as any);
    const alice = asUser(base, "ext-1");
    const bob = asUser(base, "ext-2");
    await createUser(alice, "ext-1");
    await createUser(bob, "ext-2");
    const bobsFolder = await bob.mutation(api.folders.create, { name: "Bob", userId: "ext-2" });
    await expect(
      alice.mutation(api.folders.create, { name: "Sneaky", userId: "ext-1", parentId: bobsFolder }),
    ).rejects.toThrow(/parent folder/i);
    await expect(
      alice.mutation(api.folders.create, { name: "Bogus", userId: "ext-1", parentId: "not-an-id" }),
    ).rejects.toThrow(/parent folder/i);
  });

  it("list returns only the caller's folders", async () => {
    const base = convexTest({ schema, modules } as any);
    const alice = asUser(base, "ext-1");
    const bob = asUser(base, "ext-2");
    const userId = await createUser(alice, "ext-1");
    const otherUserId = await createUser(bob, "ext-2");

    await alice.mutation(api.folders.create, { name: "Folder A", userId });
    await alice.mutation(api.folders.create, { name: "Folder B", userId });
    await bob.mutation(api.folders.create, { name: "Other User Folder", userId: otherUserId });

    const folders = await alice.query(api.folders.list, { userId });
    expect(folders.length).toBe(2);
    const names = folders.map((f: { name: string }) => f.name).sort();
    expect(names).toEqual(["Folder A", "Folder B"]);

    // Bob's id in the arg must not widen Alice's view — identity wins.
    const spoofed = await alice.query(api.folders.list, { userId: otherUserId });
    expect(spoofed.map((f: { name: string }) => f.name).sort()).toEqual(["Folder A", "Folder B"]);
  });

  // ═══════════════════════════════════════════════════════════════════
  // C1-residual (code-wxzs): identity comes from the token, never the arg
  // ═══════════════════════════════════════════════════════════════════

  it("rejects cross-user writes that supply the victim's userId", async () => {
    const base = convexTest({ schema, modules } as any);
    const victim = asUser(base, "ext-victim");
    const attacker = asUser(base, "ext-attacker");
    const victimId = await createUser(victim, "ext-victim");
    await createUser(attacker, "ext-attacker");

    const folderId = await victim.mutation(api.folders.create, {
      name: "Victim Folder",
      userId: victimId,
    });

    // Supplying the victim's externalId used to satisfy the ownership check.
    await expect(
      attacker.mutation(api.folders.rename, { id: folderId, name: "Pwned", userId: victimId })
    ).rejects.toThrow("Only the folder owner can rename it");
    await expect(
      attacker.mutation(api.folders.remove, { id: folderId, userId: victimId })
    ).rejects.toThrow("Only the folder owner can delete it");
    await expect(
      attacker.mutation(api.folders.reorder, { id: folderId, sortOrder: 9, userId: victimId })
    ).rejects.toThrow("Only the folder owner can reorder it");

    // ...and the folder is untouched.
    const folder = await victim.query(api.folders.get, { id: folderId, userId: victimId });
    expect(folder!.name).toBe("Victim Folder");

    // A cross-user read is denied too.
    expect(await attacker.query(api.folders.get, { id: folderId, userId: victimId })).toBeNull();
  });

  it("create attributes the folder to the caller, not the supplied userId", async () => {
    const base = convexTest({ schema, modules } as any);
    const attacker = asUser(base, "ext-attacker");
    await createUser(attacker, "ext-attacker");

    const folderId = await attacker.mutation(api.folders.create, {
      name: "Planted",
      userId: "ext-victim",
    });

    const victim = asUser(base, "ext-victim");
    expect(await victim.query(api.folders.get, { id: folderId, userId: "ext-victim" })).toBeNull();
    expect((await attacker.query(api.folders.list, { userId: "ext-attacker" })).length).toBe(1);
  });

  it("get returns null for nonexistent folder", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    // Create a real folder to get a valid ID format, then delete it
    const folderId = await t.mutation(api.folders.create, { name: "Temp", userId });
    await t.mutation(api.folders.remove, { id: folderId, userId });

    const result = await t.query(api.folders.get, { id: folderId });
    expect(result).toBeNull();
  });

  // ═══════════════════════════════════════════════════════════════════
  // Rename
  // ═══════════════════════════════════════════════════════════════════

  it("rename updates folder name", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const folderId = await t.mutation(api.folders.create, {
      name: "Original",
      userId,
    });

    await t.mutation(api.folders.rename, { id: folderId, name: "Renamed", userId });
    const folder = await t.query(api.folders.get, { id: folderId });
    expect(folder!.name).toBe("Renamed");
  });

  it("rename rejects system folders", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const folderId = await t.run(async (ctx) => ctx.db.insert("folders", {
      name: "Drafts", userId, isSystem: true, sortOrder: 0, createdAt: Date.now(), updatedAt: Date.now(),
    }));

    await expect(
      t.mutation(api.folders.rename, { id: folderId, name: "Not Drafts", userId })
    ).rejects.toThrow("Cannot rename system folders");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Hierarchical Folders (Parent/Child)
  // ═══════════════════════════════════════════════════════════════════

  it("create supports parentId for nesting", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const parentId = await t.mutation(api.folders.create, {
      name: "Parent",
      userId,
    });
    const childId = await t.mutation(api.folders.create, {
      name: "Child",
      userId,
      parentId,
    });

    const child = await t.query(api.folders.get, { id: childId });
    expect(child!.parentId).toBe(parentId);
  });

  // ═══════════════════════════════════════════════════════════════════
  // Delete Cascade
  // ═══════════════════════════════════════════════════════════════════

  it("delete reparents child folders to root", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");

    const parentId = await t.mutation(api.folders.create, {
      name: "Parent",
      userId,
    });
    const childId = await t.mutation(api.folders.create, {
      name: "Child",
      userId,
      parentId,
    });

    await t.mutation(api.folders.remove, { id: parentId, userId });

    // Child should still exist but with no parent
    const child = await t.query(api.folders.get, { id: childId });
    expect(child).toBeDefined();
    expect(child!.parentId).toBeUndefined();
  });

  it("delete moves workspaces to root", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    // workspaces.userId is v.id("users") while folders.userId is the externalId
    // string, so this test needs both handles for the same person.
    const userDocId = await t.mutation(api.users.getOrCreate, {
      externalId: "ext-1",
      name: "User ext-1",
    });

    const folderId = await t.mutation(api.folders.create, {
      name: "Work",
      userId,
    });

    // Create a workspace in that folder
    await t.mutation(api.workspaces.create, {
      uuid: "ws-in-folder",
      name: "In Folder WS",
      userId: userDocId,
      folderId,
      visibility: "private",
    });

    await t.mutation(api.folders.remove, { id: folderId, userId });

    // Workspace should have no folder
    const ws = await t.query(api.workspaces.getByUuid, {
      uuid: "ws-in-folder",
      requestingUserId: userDocId,
    });
    expect(ws).toBeDefined();
    expect(ws!.folderId).toBeUndefined();
  });

  it("delete rejects system folders", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const folderId = await t.run(async (ctx) => ctx.db.insert("folders", {
      name: "History", userId, isSystem: true, sortOrder: 0, createdAt: Date.now(), updatedAt: Date.now(),
    }));

    await expect(
      t.mutation(api.folders.remove, { id: folderId, userId })
    ).rejects.toThrow("Cannot delete system folders");
  });

  it("delete is safe for empty folder (no children/workspaces)", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const folderId = await t.mutation(api.folders.create, {
      name: "Empty",
      userId,
    });

    // Should not throw
    await t.mutation(api.folders.remove, { id: folderId, userId });

    const result = await t.query(api.folders.get, { id: folderId });
    expect(result).toBeNull();
  });
});
