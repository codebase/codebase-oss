import { describe, it, expect } from "vitest";
import { internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const KEY = {
  userId: "u1", keyHash: "hash-old", prefix: "cb_live_old", name: "Primary",
  scopes: ["projects:read"], environment: "live" as const, expiresAt: null, createdAt: 1,
  budgetCredits: 500,
};

async function keyRow(t: ReturnType<typeof testAnon>, prefix: string) {
  return await t.run(async (ctx) =>
    ctx.db.query("apiKeys").withIndex("by_prefix", (q: any) => q.eq("prefix", prefix)).first(),
  );
}

describe("apiKeys.touch", () => {
  it("writes lastUsedAt at most once a minute", async () => {
    const t = testAnon();
    await t.mutation(internal.apiKeys.create, KEY);
    await t.mutation(internal.apiKeys.touch, { keyHash: "hash-old" });
    const first = (await keyRow(t, "cb_live_old"))!.lastUsedAt;
    expect(first).toBeTypeOf("number");

    await t.mutation(internal.apiKeys.touch, { keyHash: "hash-old" });
    expect((await keyRow(t, "cb_live_old"))!.lastUsedAt).toBe(first);

    await t.run(async (ctx) => {
      const k = await ctx.db.query("apiKeys").withIndex("by_prefix", (q: any) => q.eq("prefix", "cb_live_old")).first();
      await ctx.db.patch(k!._id, { lastUsedAt: Date.now() - 61_000 });
    });
    await t.mutation(internal.apiKeys.touch, { keyHash: "hash-old" });
    expect((await keyRow(t, "cb_live_old"))!.lastUsedAt).toBeGreaterThan(Date.now() - 5_000);
  });
});

describe("apiKeys.rotate", () => {
  it("creates the new key from the live row and revokes the old one in one step", async () => {
    const t = testAnon();
    await t.mutation(internal.apiKeys.create, { ...KEY, creditsSpent: 120, buildCount: 3 });
    const res = await t.mutation(internal.apiKeys.rotate, {
      userId: "u1", oldPrefix: "cb_live_old", newPrefix: "cb_live_new", newKeyHash: "hash-new",
    });
    expect(res).toEqual({ ok: true });
    const old = await keyRow(t, "cb_live_old");
    const fresh = await keyRow(t, "cb_live_new");
    expect(old!.revokedAt).toBeTypeOf("number");
    expect(fresh).toMatchObject({
      userId: "u1", keyHash: "hash-new", name: "Primary", scopes: ["projects:read"],
      budgetCredits: 500, creditsSpent: 120, buildCount: 3, revokedAt: null,
    });
  });

  it("refuses another user's key, a revoked key, a connector grant, and a second rotation", async () => {
    const t = testAnon();
    await t.mutation(internal.apiKeys.create, KEY);
    expect(await t.mutation(internal.apiKeys.rotate, {
      userId: "u2", oldPrefix: "cb_live_old", newPrefix: "cb_live_x", newKeyHash: "h",
    })).toEqual({ ok: false, reason: "not_found" });
    await t.mutation(internal.apiKeys.rotate, { userId: "u1", oldPrefix: "cb_live_old", newPrefix: "cb_live_n1", newKeyHash: "h1" });
    expect(await t.mutation(internal.apiKeys.rotate, {
      userId: "u1", oldPrefix: "cb_live_old", newPrefix: "cb_live_n2", newKeyHash: "h2",
    })).toEqual({ ok: false, reason: "not_found" });
    expect(await keyRow(t, "cb_live_n2")).toBeNull();

    await t.mutation(internal.apiKeys.create, { ...KEY, prefix: "cb_mcp_g", keyHash: "hg", oauthClientId: "mcp" });
    expect(await t.mutation(internal.apiKeys.rotate, {
      userId: "u1", oldPrefix: "cb_mcp_g", newPrefix: "cb_live_n3", newKeyHash: "h3",
    })).toEqual({ ok: false, reason: "connector_grant" });
  });
});
