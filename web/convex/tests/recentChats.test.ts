import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api } from "../_generated/api";
import { asUser } from "./helpers/identity";
import { modules } from "./test.setup";

describe("recentChats", () => {
  const ct = () => convexTest({ schema, modules } as any);

  // Helper: create a user so we get a valid Id<"users">
  async function createUser(t: any, externalId = "ext-test") {
    return await t.run(async (ctx: any) => {
      return ctx.db.insert("users", {
        externalId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });
  }

  it("upsert creates a new entry", async () => {
    const t = ct();
    const userId = await createUser(t);
    await asUser(t, "ext-test").mutation(api.recentChats.upsert, {
      userId,
      workspaceUuid: "ws-1",
      chatId: "c1",
      title: "Chat One",
    });
    const list = await asUser(t, "ext-test").query(api.recentChats.list, { userId });
    expect(list.length).toBe(1);
    expect(list[0]!.title).toBe("Chat One");
  });

  it("upsert updates existing entry by chatId", async () => {
    const t = ct();
    const userId = await createUser(t);
    await asUser(t, "ext-test").mutation(api.recentChats.upsert, {
      userId,
      workspaceUuid: "ws-1",
      chatId: "c1",
      title: "Original",
    });
    await asUser(t, "ext-test").mutation(api.recentChats.upsert, {
      userId,
      workspaceUuid: "ws-1",
      chatId: "c1",
      title: "Updated",
    });
    const list = await asUser(t, "ext-test").query(api.recentChats.list, { userId });
    expect(list.length).toBe(1);
    expect(list[0]!.title).toBe("Updated");
  });

  it("remove deletes the entry", async () => {
    const t = ct();
    const userId = await createUser(t);
    await asUser(t, "ext-test").mutation(api.recentChats.upsert, {
      userId,
      workspaceUuid: "ws-1",
      chatId: "c1",
      title: "To Remove",
    });
    await asUser(t, "ext-test").mutation(api.recentChats.remove, { userId, chatId: "c1" });
    const list = await asUser(t, "ext-test").query(api.recentChats.list, { userId });
    expect(list.length).toBe(0);
  });

  it("rejects unauthenticated reads", async () => {
    const t = ct();
    const userId = await createUser(t);
    await expect(
      t.query(api.recentChats.list, { userId }),
    ).rejects.toThrow(/Unauthenticated/);
  });

  it("rejects mismatched caller identity on reads and writes", async () => {
    const t = ct();
    const aliceId = await createUser(t, "alice");
    const bobId = await createUser(t, "bob");

    await expect(
      asUser(t, "alice").query(api.recentChats.list, { userId: bobId }),
    ).rejects.toThrow(/caller identity does not match/i);

    await expect(
      asUser(t, "alice").mutation(api.recentChats.upsert, {
        userId: bobId,
        workspaceUuid: "ws-1",
        chatId: "c1",
        title: "Intrusion",
      }),
    ).rejects.toThrow(/caller identity does not match/i);

    await asUser(t, "alice").mutation(api.recentChats.upsert, {
      userId: aliceId,
      workspaceUuid: "ws-1",
      chatId: "c1",
      title: "Owned chat",
    });

    await expect(
      asUser(t, "bob").mutation(api.recentChats.remove, {
        userId: aliceId,
        chatId: "c1",
      }),
    ).rejects.toThrow(/caller identity does not match/i);
  });
});
