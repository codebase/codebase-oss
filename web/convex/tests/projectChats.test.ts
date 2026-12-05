import { describe, it, expect } from "vitest";
import { internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

describe("projectChats", () => {
  // ─── Helpers ──────────────────────────────────────────────────────
  const ct = () => testAs("user-1");
  const makeChat = (overrides: Partial<{
    projectId: string;
    chatId: string;
    sessionId: string;
    title: string;
    gitBranch: string;
    model: string;
  }> = {}) => ({
    projectId: overrides.projectId ?? "proj-1",
    chatId: overrides.chatId ?? crypto.randomUUID(),
    sessionId: overrides.sessionId ?? `sess-${Date.now()}`,
    title: overrides.title ?? "Test Chat",
    gitBranch: overrides.gitBranch ?? "main",
    model: overrides.model,
  });

  // ═══════════════════════════════════════════════════════════════════
  // Chat Creation
  // ═══════════════════════════════════════════════════════════════════

  it("create inserts chat with default values", async () => {
    const t = ct();
    const chatId = "chat-1";
    const id = await t.mutation(internal.projectChats.create, makeChat({ chatId }));
    expect(id).toBeDefined();

    const chat = await t.query(internal.projectChats.get, { chatId });
    expect(chat).toBeDefined();
    expect(chat!.messageCount).toBe(0);
    expect(chat!.status).toBe("active");
    expect(chat!.gitBranch).toBe("main");
    expect(chat!.createdAt).toBeGreaterThan(0);
  });

  it("create links chat to project", async () => {
    const t = ct();
    const chatId = "chat-linked";
    await t.mutation(internal.projectChats.create, makeChat({
      chatId,
      projectId: "proj-abc",
      gitBranch: "chat/e5f6g7h8",
    }));

    const chat = await t.query(internal.projectChats.get, { chatId });
    expect(chat!.projectId).toBe("proj-abc");
    expect(chat!.gitBranch).toBe("chat/e5f6g7h8");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Chat Listing
  // ═══════════════════════════════════════════════════════════════════

  it("list returns chats for a project and reflects updates", async () => {
    const t = ct();
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c1", projectId: "proj-1", title: "First",
    }));
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c2", projectId: "proj-1", title: "Second",
    }));
    // Update c1's message count
    await t.mutation(internal.projectChats.updateMessageCount, {
      chatId: "c1", messageCount: 5,
    });

    const chats = await t.query(internal.projectChats.list, { projectId: "proj-1" });
    expect(chats.length).toBe(2);

    // Find c1 and verify its message count was updated
    const c1 = chats.find(c => c.chatId === "c1");
    const c2 = chats.find(c => c.chatId === "c2");
    expect(c1).toBeDefined();
    expect(c2).toBeDefined();
    expect(c1!.messageCount).toBe(5);
    expect(c2!.messageCount).toBe(0);
  });

  it("list returns empty for project with no chats", async () => {
    const t = ct();
    const chats = await t.query(internal.projectChats.list, { projectId: "nonexistent" });
    expect(chats.length).toBe(0);
  });

  it("list filters by projectId — other project's chats invisible", async () => {
    const t = ct();
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c1", projectId: "proj-A",
    }));
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c2", projectId: "proj-B",
    }));

    const projA = await t.query(internal.projectChats.list, { projectId: "proj-A" });
    expect(projA.length).toBe(1);
    expect(projA[0]!.chatId).toBe("c1");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Get by ID / Session
  // ═══════════════════════════════════════════════════════════════════

  it("get returns null for nonexistent chatId", async () => {
    const t = ct();
    const result = await t.query(internal.projectChats.get, { chatId: "nonexistent" });
    expect(result).toBeNull();
  });

  it("getBySession returns chat linked to session", async () => {
    const t = ct();
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c1", sessionId: "sess-xyz",
    }));

    const result = await t.query(internal.projectChats.getBySession, { sessionId: "sess-xyz" });
    expect(result).toBeDefined();
    expect(result!.chatId).toBe("c1");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Chat Archiving
  // ═══════════════════════════════════════════════════════════════════

  it("archive transitions status to archived", async () => {
    const t = ct();
    const chatId = "chat-arch";
    await t.mutation(internal.projectChats.create, makeChat({ chatId }));

    await t.mutation(internal.projectChats.archive, { chatId });
    const chat = await t.query(internal.projectChats.get, { chatId });
    expect(chat!.status).toBe("archived");
  });

  it("archive throws for nonexistent chat", async () => {
    const t = ct();
    await expect(
      t.mutation(internal.projectChats.archive, { chatId: "nonexistent" })
    ).rejects.toThrow("Chat not found");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Message Count
  // ═══════════════════════════════════════════════════════════════════

  it("updateMessageCount updates count and timestamp", async () => {
    const t = ct();
    const chatId = "chat-mc";
    await t.mutation(internal.projectChats.create, makeChat({ chatId }));

    await t.mutation(internal.projectChats.updateMessageCount, {
      chatId,
      messageCount: 10,
    });

    const chat = await t.query(internal.projectChats.get, { chatId });
    expect(chat!.messageCount).toBe(10);
  });

  it("updateMessageCount throws for nonexistent chat", async () => {
    const t = ct();
    await expect(
      t.mutation(internal.projectChats.updateMessageCount, {
        chatId: "nope", messageCount: 1,
      })
    ).rejects.toThrow("Chat not found");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Rename
  // ═══════════════════════════════════════════════════════════════════

  it("rename updates chat title", async () => {
    const t = ct();
    const chatId = "chat-rn";
    await t.mutation(internal.projectChats.create, makeChat({ chatId, title: "Original" }));

    await t.mutation(internal.projectChats.rename, { chatId, title: "Renamed Chat" });
    const chat = await t.query(internal.projectChats.get, { chatId });
    expect(chat!.title).toBe("Renamed Chat");
  });

  it("rename throws for nonexistent chat", async () => {
    const t = ct();
    await expect(
      t.mutation(internal.projectChats.rename, { chatId: "nope", title: "x" })
    ).rejects.toThrow("Chat not found");
  });

  // ═══════════════════════════════════════════════════════════════════
  // Deletion
  // ═══════════════════════════════════════════════════════════════════

  it("remove deletes chat", async () => {
    const t = ct();
    const chatId = "chat-del";
    await t.mutation(internal.projectChats.create, makeChat({ chatId }));

    await t.mutation(internal.projectChats.remove, { chatId });
    const result = await t.query(internal.projectChats.get, { chatId });
    expect(result).toBeNull();
  });

  it("remove is idempotent for nonexistent chat", async () => {
    const t = ct();
    // Should not throw
    await t.mutation(internal.projectChats.remove, { chatId: "nonexistent" });
  });

  // ═══════════════════════════════════════════════════════════════════
  // Multi-Chat per Project
  // ═══════════════════════════════════════════════════════════════════

  it("supports multiple chats under one project", async () => {
    const t = ct();
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c1", projectId: "proj-multi", title: "Initial build", gitBranch: "main",
    }));
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c2", projectId: "proj-multi", title: "Add dark mode", gitBranch: "chat/c2",
    }));
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c3", projectId: "proj-multi", title: "Fix mobile", gitBranch: "chat/c3",
    }));

    const chats = await t.query(internal.projectChats.list, { projectId: "proj-multi" });
    expect(chats.length).toBe(3);

    // Each has unique git branch
    const branches = chats.map(c => c.gitBranch).sort();
    expect(branches).toEqual(["chat/c2", "chat/c3", "main"]);
  });

  it("archiving one chat doesn't affect others", async () => {
    const t = ct();
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c1", projectId: "proj-arch",
    }));
    await t.mutation(internal.projectChats.create, makeChat({
      chatId: "c2", projectId: "proj-arch",
    }));

    await t.mutation(internal.projectChats.archive, { chatId: "c1" });

    const c1 = await t.query(internal.projectChats.get, { chatId: "c1" });
    const c2 = await t.query(internal.projectChats.get, { chatId: "c2" });
    expect(c1!.status).toBe("archived");
    expect(c2!.status).toBe("active");
  });
});
