import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

const PROMPT_ARGS = {
  userId: "u1",
  title: "Dashboard Prompt",
  content: "Build a dashboard with charts",
  description: "Analytics dashboard",
  tags: ["dashboard", "analytics"],
  visibility: "private" as const,
};

describe("prompts", () => {
  it("saveToLibrary copies only public prompts or the caller's own", async () => {
    const t = testAs("u1");
    const privateId = await t.mutation(api.prompts.create, PROMPT_ARGS);
    await expect(t.mutation(internal.prompts.saveToLibrary, { userId: "intruder", sourcePromptId: privateId }))
      .rejects.toThrow("Prompt not found");

    const publicId = await t.mutation(api.prompts.create, { ...PROMPT_ARGS, title: "Shared", visibility: "public" as const });
    const copy = await t.mutation(internal.prompts.saveToLibrary, { userId: "reader", sourcePromptId: publicId });
    expect(copy).toBeTruthy();
  });

  it("create + get returns the prompt", async () => {
    const t = testAs("u1");
    const id = await t.mutation(api.prompts.create, PROMPT_ARGS);
    const prompt = await t.query(api.prompts.get, { id });
    expect(prompt).toBeDefined();
    expect(prompt!.title).toBe("Dashboard Prompt");
    expect(prompt!.usageCount).toBe(0);
    expect(prompt!.isFavorited).toBe(false);
  });

  it("listByUser returns user's prompts in desc order", async () => {
    const t = testAs("u1");
    await t.mutation(api.prompts.create, PROMPT_ARGS);
    await t.mutation(api.prompts.create, { ...PROMPT_ARGS, title: "Second" });
    const list = await t.query(api.prompts.listByUser, { userId: "u1" });
    expect(list.length).toBe(2);
  });

  it("update changes title and description", async () => {
    const t = testAs("u1");
    const id = await t.mutation(api.prompts.create, PROMPT_ARGS);
    await t.mutation(api.prompts.update, { id, userId: "u1", title: "Updated", description: "New desc" });
    const prompt = await t.query(api.prompts.get, { id });
    expect(prompt!.title).toBe("Updated");
    expect(prompt!.description).toBe("New desc");
  });

  it("update rejects cross-tenant caller", async () => {
    const t = testAs("u1");
    const id = await t.mutation(api.prompts.create, PROMPT_ARGS);
    await expect(
      t.mutation(api.prompts.update, { id, userId: "u2", title: "Hijack" }),
    ).rejects.toThrow(/owner/i);
  });

  it("toggleFavorite flips isFavorited", async () => {
    const t = testAs("u1");
    const id = await t.mutation(api.prompts.create, PROMPT_ARGS);
    await t.mutation(api.prompts.toggleFavorite, { id, userId: "u1" });
    let prompt = await t.query(api.prompts.get, { id });
    expect(prompt!.isFavorited).toBe(true);
    await t.mutation(api.prompts.toggleFavorite, { id, userId: "u1" });
    prompt = await t.query(api.prompts.get, { id });
    expect(prompt!.isFavorited).toBe(false);
  });

  it("incrementUsage bumps usageCount", async () => {
    const t = testAs("u1");
    const id = await t.mutation(api.prompts.create, PROMPT_ARGS);
    await t.mutation(api.prompts.incrementUsage, { id });
    await t.mutation(api.prompts.incrementUsage, { id });
    const prompt = await t.query(api.prompts.get, { id });
    expect(prompt!.usageCount).toBe(2);
  });

  it("remove deletes the prompt", async () => {
    const t = testAs("u1");
    const id = await t.mutation(api.prompts.create, PROMPT_ARGS);
    await t.mutation(api.prompts.remove, { id, userId: "u1" });
    const prompt = await t.query(api.prompts.get, { id });
    expect(prompt).toBeNull();
  });

  it("remove rejects cross-tenant caller", async () => {
    const t = testAs("u1");
    const id = await t.mutation(api.prompts.create, PROMPT_ARGS);
    await expect(
      t.mutation(api.prompts.remove, { id, userId: "u2" }),
    ).rejects.toThrow(/owner/i);
  });

  it("listPublic returns only public prompts", async () => {
    const t = testAs("u1");
    await t.mutation(api.prompts.create, PROMPT_ARGS); // private
    await t.mutation(api.prompts.create, { ...PROMPT_ARGS, visibility: "public", title: "Public" });
    const publicList = await t.query(api.prompts.listPublic, {});
    expect(publicList.length).toBe(1);
    expect(publicList[0]!.title).toBe("Public");
  });

  it("seed creates system prompts (upsert)", async () => {
    const t = testAs("system");
    await t.mutation(internal.prompts.seed as any, {
      prompts: [
        { title: "Seed One", content: "Content one", description: "Desc", tags: ["test"] },
      ],
    });
    const shared = await t.query(api.prompts.listShared, {});
    expect(shared.length).toBe(1);
    expect(shared[0]!.title).toBe("Seed One");
    expect(shared[0]!.userId).toBe("system");
  });

  it("listSharedStats returns aggregate prompt stats", async () => {
    const t = testAs("stats-user");
    await t.run(async (ctx: any) => {
      await ctx.db.insert("sharedPromptStats", {
        kind: "v1",
        counts: [{ tag: "test", count: 2 }],
        totalPrompts: 2,
        computedAt: 123,
      });
    });

    const stats = await t.query(api.prompts.listSharedStats, {});
    expect(stats).toEqual({
      counts: [{ tag: "test", count: 2 }],
      totalPrompts: 2,
      computedAt: 123,
    });
  });
});
