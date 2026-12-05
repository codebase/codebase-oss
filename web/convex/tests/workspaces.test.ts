import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";
import { modules } from "./test.setup";

describe("workspaces", () => {
  // Helper: create a user and return their Convex ID
  async function createUser(t: ReturnType<typeof testAs>, externalId: string) {
    return await t.mutation(api.users.getOrCreate, { externalId, name: `User ${externalId}` });
  }

  it("create inserts workspace with timestamps", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const wsId = await t.mutation(api.workspaces.create, {
      uuid: "ws-uuid-1",
      name: "My Workspace",
      userId,
      visibility: "private",
    });
    expect(wsId).toBeDefined();
  });

  // Identity now comes from the token, so a genuine second caller is required —
  // passing someone else's id as `requestingUserId` no longer changes who you are.
  async function twoUsers() {
    const base = convexTest({ schema, modules } as any);
    const asOwner = base.withIdentity({ subject: "ext-1" });
    const asOther = base.withIdentity({ subject: "ext-2" });
    const ownerId = await createUser(asOwner, "ext-1");
    const otherId = await createUser(asOther, "ext-2");
    return { asOwner, asOther, ownerId, otherId };
  }

  it("getByUuid returns public workspace to anyone", async () => {
    const { asOwner, asOther, ownerId, otherId } = await twoUsers();
    await asOwner.mutation(api.workspaces.create, {
      uuid: "ws-pub",
      name: "Public WS",
      userId: ownerId,
      visibility: "public",
    });
    const result = await asOther.query(api.workspaces.getByUuid, {
      uuid: "ws-pub",
      requestingUserId: otherId,
    });
    expect(result).toBeDefined();
    expect(result!.isOwner).toBe(false);
  });

  it("getByUuid returns null for private workspace when non-owner requests", async () => {
    const { asOwner, asOther, ownerId, otherId } = await twoUsers();
    await asOwner.mutation(api.workspaces.create, {
      uuid: "ws-priv",
      name: "Private WS",
      userId: ownerId,
      visibility: "private",
    });
    const result = await asOther.query(api.workspaces.getByUuid, {
      uuid: "ws-priv",
      requestingUserId: otherId,
    });
    expect(result).toBeNull();
  });

  it("getByUuid ignores a spoofed requestingUserId naming the owner", async () => {
    const { asOwner, asOther, ownerId } = await twoUsers();
    await asOwner.mutation(api.workspaces.create, {
      uuid: "ws-spoof",
      name: "Private WS",
      userId: ownerId,
      visibility: "private",
    });
    // The classic IDOR: claim to be the owner. The token still says otherwise.
    const result = await asOther.query(api.workspaces.getByUuid, {
      uuid: "ws-spoof",
      requestingUserId: ownerId,
    });
    expect(result).toBeNull();
  });

  it("getByUuid without a token ignores requestingUserId: public only", async () => {
    const base = convexTest({ schema, modules } as any);
    const asOwner = base.withIdentity({ subject: "ext-1" });
    const ownerId = await createUser(asOwner, "ext-1");
    await asOwner.mutation(api.workspaces.create, { uuid: "ws-anon-priv", name: "P", userId: ownerId, visibility: "private" });
    await asOwner.mutation(api.workspaces.create, { uuid: "ws-anon-pub", name: "Q", userId: ownerId, visibility: "public" });

    // Anonymous caller naming the owner — the unauthenticated IDOR.
    expect(await base.query(api.workspaces.getByUuid, { uuid: "ws-anon-priv", requestingUserId: ownerId })).toBeNull();
    const pub = await base.query(api.workspaces.getByUuid, { uuid: "ws-anon-pub", requestingUserId: ownerId });
    expect(pub!.isOwner).toBe(false);
  });

  it("getByUuid returns private workspace to owner", async () => {
    const t = testAs("ext-1");
    const ownerId = await createUser(t, "ext-1");
    await t.mutation(api.workspaces.create, {
      uuid: "ws-priv",
      name: "Private WS",
      userId: ownerId,
      visibility: "private",
    });
    const result = await t.query(api.workspaces.getByUuid, {
      uuid: "ws-priv",
      requestingUserId: ownerId,
    });
    expect(result).toBeDefined();
    expect(result!.isOwner).toBe(true);
  });

  it("listByUser returns workspaces ordered by updatedAt desc", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    await t.mutation(api.workspaces.create, { uuid: "ws-1", name: "WS1", userId, visibility: "private" });
    const ws2 = await t.mutation(api.workspaces.create, { uuid: "ws-2", name: "WS2", userId, visibility: "private" });
    // Update ws2 to make it more recent
    await t.mutation(internal.workspaces.update, { id: ws2, name: "WS2 Updated" });
    const list = await t.query(api.workspaces.listByUser, { userId });
    expect(list.length).toBe(2);
    expect(list[0]!.name).toBe("WS2 Updated");
  });

  it("update patches fields and refreshes updatedAt", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const wsId = await t.mutation(api.workspaces.create, {
      uuid: "ws-up",
      name: "Original",
      userId,
      visibility: "private",
    });
    await t.mutation(internal.workspaces.update, { id: wsId, name: "Renamed", visibility: "public" });
    const ws = await t.query(api.workspaces.getByUuid, { uuid: "ws-up" });
    expect(ws!.name).toBe("Renamed");
    expect(ws!.visibility).toBe("public");
  });

  it("remove deletes workspace", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const wsId = await t.mutation(api.workspaces.create, {
      uuid: "ws-del",
      name: "Delete Me",
      userId,
      visibility: "private",
    });
    await t.mutation(internal.workspaces.remove, { id: wsId });
    const ws = await t.query(api.workspaces.getByUuid, { uuid: "ws-del" });
    expect(ws).toBeNull();
  });

  // ─── Folders ──────────────────────────────────────────────────────
  it("deleteFolder moves workspaces and children to root", async () => {
    const t = testAs("ext-1");
    const userId = await createUser(t, "ext-1");
    const folderId = await t.mutation(api.workspaces.createFolder, {
      name: "My Folder",
      userId,
    });
    const childFolder = await t.mutation(api.workspaces.createFolder, {
      name: "Child",
      parentId: folderId,
      userId,
    });
    await t.mutation(api.workspaces.create, {
      uuid: "ws-in-folder",
      name: "In Folder",
      userId,
      folderId,
      visibility: "private",
    });

    await t.mutation(internal.workspaces.deleteFolder, { id: folderId });

    // Workspace should now have no folder
    const ws = await t.query(api.workspaces.getByUuid, { uuid: "ws-in-folder", requestingUserId: userId });
    expect(ws!.folderId).toBeUndefined();

    // Child folder should be at root (no parent)
    const folders = await t.query(api.workspaces.listFolders, { userId });
    const child = folders.find((f: any) => f._id === childFolder);
    expect(child?.parentId).toBeUndefined();
  });
});
