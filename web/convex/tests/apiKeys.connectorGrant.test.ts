/**
 * A user reconnecting the same connector (same OAuth client) keeps one
 * connected app: the active grant is reused with the newly chosen limit and
 * scopes, and its spend carries over. Duplicates left by older reconnects
 * are folded into it and revoked.
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const BASE = {
  userId: "u1",
  name: "Claude",
  scopes: ["builds:read", "builds:write"],
  oauthClientId: "mcp_abc",
};

function grantArgs(prefix: string, budgetCredits: number | null, extra: Record<string, unknown> = {}) {
  return { ...BASE, prefix, keyHash: `hash-${prefix}`, budgetCredits, createdAt: Date.now(), ...extra };
}

async function activeGrants(t: ReturnType<typeof testAnon>, userId = "u1") {
  const rows = await t.query(internal.apiKeys.listByUser, { userId });
  return rows.filter((row: any) => row.oauthClientId && !row.revokedAt);
}

describe("apiKeys.upsertConnectorGrant", () => {
  it("creates a grant the first time a user approves a client", async () => {
    const t = testAnon();
    const result = await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_first0001", 20_000));
    expect(result).toEqual({ prefix: "cb_mcp_first0001", reused: false });
    const [grant] = await activeGrants(t);
    expect(grant).toMatchObject({ prefix: "cb_mcp_first0001", budgetCredits: 20_000, creditsSpent: 0, environment: "live" });
  });

  it("reuses the active grant on reconnect with the new limit and existing spend", async () => {
    const t = testAnon();
    await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_first0001", 20_000));
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("apiKeys").withIndex("by_prefix", (q: any) => q.eq("prefix", "cb_mcp_first0001")).first();
      await ctx.db.patch(row._id, { creditsSpent: 4_000, buildCount: 3 });
    });

    const again = await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_second001", 5_000, {
      scopes: ["builds:read"],
    }));

    expect(again).toEqual({ prefix: "cb_mcp_first0001", reused: true });
    const grants = await activeGrants(t);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      prefix: "cb_mcp_first0001", budgetCredits: 5_000, scopes: ["builds:read"], creditsSpent: 4_000, buildCount: 3,
    });
  });

  it("keeps separate grants for different clients and different users", async () => {
    const t = testAnon();
    await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_first0001", null));
    await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_other0001", null, { oauthClientId: "mcp_other" }));
    await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_user20001", null, { userId: "u2" }));
    expect(await activeGrants(t)).toHaveLength(2);
    expect(await activeGrants(t, "u2")).toHaveLength(1);
  });

  it("does not reuse a revoked grant", async () => {
    const t = testAnon();
    await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_first0001", null));
    await t.mutation(internal.apiKeys.revoke, { userId: "u1", prefix: "cb_mcp_first0001" });
    const result = await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_second001", null));
    expect(result).toEqual({ prefix: "cb_mcp_second001", reused: false });
  });

  it("folds existing duplicates into the newest grant and revokes them and their tokens", async () => {
    const t = testAnon();
    const now = Date.now();
    await t.mutation(internal.apiKeys.create, {
      ...grantArgs("cb_mcp_old00001", 1_000, { createdAt: now - 2_000 }), environment: "live", expiresAt: null, creditsSpent: 300, buildCount: 1,
    });
    await t.mutation(internal.apiKeys.create, {
      ...grantArgs("cb_mcp_new00001", 1_000, { createdAt: now - 1_000 }), environment: "live", expiresAt: null, creditsSpent: 200, buildCount: 2,
    });
    await t.mutation(internal.oauth.createToken, {
      userId: "u1", clientId: "mcp_abc", refreshToken: "rt-old", scopes: ["builds:read"], grantPrefix: "cb_mcp_old00001",
    });
    await t.mutation(internal.oauth.createToken, {
      userId: "u1", clientId: "mcp_abc", refreshToken: "rt-new", scopes: ["builds:read"], grantPrefix: "cb_mcp_new00001",
    });

    const result = await t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_third001", 9_000));

    expect(result).toEqual({ prefix: "cb_mcp_new00001", reused: true });
    const grants = await activeGrants(t);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ prefix: "cb_mcp_new00001", budgetCredits: 9_000, creditsSpent: 500, buildCount: 3 });
    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-old", clientId: "mcp_abc" })).toBeNull();
    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-new", clientId: "mcp_abc" }))
      .toMatchObject({ grantPrefix: "cb_mcp_new00001" });
  });

  it("rejects an invalid limit", async () => {
    const t = testAnon();
    await expect(t.mutation(internal.apiKeys.upsertConnectorGrant, grantArgs("cb_mcp_first0001", -5))).rejects.toThrow();
  });
});
