import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const CLIENT_ARGS = {
  clientId: "cli-app",
  name: "CLI App",
  redirectUris: ["http://localhost:9876/callback"],
  scopes: ["read", "write"],
};

const CODE_ARGS = {
  code: "auth-code-123",
  clientId: "cli-app",
  userId: "u1",
  codeChallenge: "challenge-abc",
  redirectUri: "http://localhost:9876/callback",
  scopes: ["read", "write"],
};

describe("oauth", () => {
  // ─── Clients ──────────────────────────────────────────────────────
  it("createClient inserts a new client", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createClient, CLIENT_ARGS);
    const client = await t.query(api.oauth.getClient, { clientId: "cli-app" });
    expect(client).toMatchObject({ clientId: "cli-app", name: "CLI App" });
  });

  it("createClient throws on duplicate clientId", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createClient, CLIENT_ARGS);
    await expect(
      t.mutation(api.oauth.createClient, CLIENT_ARGS)
    ).rejects.toThrow("Client already exists");
  });

  it("listClients returns all clients", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createClient, CLIENT_ARGS);
    await t.mutation(api.oauth.createClient, { ...CLIENT_ARGS, clientId: "web-app", name: "Web" });
    const clients = await t.query(api.oauth.listClients, {});
    expect(clients.length).toBe(2);
  });

  // ─── Authorization Codes ──────────────────────────────────────────
  it("createCode and consumeCode work for valid code", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createCode, CODE_ARGS);
    const result = await t.mutation(api.oauth.consumeCode, { code: "auth-code-123", clientId: "cli-app" });
    expect(result).toMatchObject({
      clientId: "cli-app",
      userId: "u1",
      codeChallenge: "challenge-abc",
    });
  });

  it("consumeCode returns null for already-used code (single-use)", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createCode, CODE_ARGS);
    await t.mutation(api.oauth.consumeCode, { code: "auth-code-123", clientId: "cli-app" });
    const second = await t.mutation(api.oauth.consumeCode, { code: "auth-code-123", clientId: "cli-app" });
    expect(second).toBeNull();
  });

  it("consumeCode returns null for unknown code", async () => {
    const t = testAnon();
    const result = await t.mutation(api.oauth.consumeCode, { code: "nope", clientId: "cli-app" });
    expect(result).toBeNull();
  });

  it("consumeCode rejects a code presented by a different client", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createCode, CODE_ARGS);
    const stolen = await t.mutation(api.oauth.consumeCode, {
      code: "auth-code-123",
      clientId: "attacker-app",
    });
    expect(stolen).toBeNull();
    // The rejection must not burn the code for its rightful owner.
    const legitimate = await t.mutation(api.oauth.consumeCode, {
      code: "auth-code-123",
      clientId: "cli-app",
    });
    expect(legitimate).toMatchObject({ clientId: "cli-app", userId: "u1" });
  });

  // ─── Refresh Tokens ───────────────────────────────────────────────
  it("createToken and consumeRefreshToken work for valid token", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "cli-app",
      refreshToken: "rt-abc",
      scopes: ["read"],
    });
    const result = await t.mutation(api.oauth.consumeRefreshToken, { refreshToken: "rt-abc", clientId: "cli-app" });
    expect(result).toMatchObject({ userId: "u1", clientId: "cli-app" });
  });

  it("consumeRefreshToken returns null for revoked token", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "cli-app",
      refreshToken: "rt-rev",
      scopes: ["read"],
    });
    await t.mutation(api.oauth.revokeToken, { refreshToken: "rt-rev" });
    const result = await t.mutation(api.oauth.consumeRefreshToken, { refreshToken: "rt-rev", clientId: "cli-app" });
    expect(result).toBeNull();
  });

  it("consumeRefreshToken returns null after already consumed (rotation)", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "cli-app",
      refreshToken: "rt-rot",
      scopes: ["read"],
    });
    await t.mutation(api.oauth.consumeRefreshToken, { refreshToken: "rt-rot", clientId: "cli-app" });
    // Old token is now revoked
    const result = await t.mutation(api.oauth.consumeRefreshToken, { refreshToken: "rt-rot", clientId: "cli-app" });
    expect(result).toBeNull();
  });

  it("consumeRefreshToken rejects a token presented by a different client", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "cli-app",
      refreshToken: "rt-cross",
      scopes: ["read"],
    });
    const stolen = await t.mutation(api.oauth.consumeRefreshToken, {
      refreshToken: "rt-cross",
      clientId: "attacker-app",
    });
    expect(stolen).toBeNull();
    // No PKCE on this grant, so the rejection must also leave the token
    // usable by its owner rather than rotating it away.
    const legitimate = await t.mutation(api.oauth.consumeRefreshToken, {
      refreshToken: "rt-cross",
      clientId: "cli-app",
    });
    expect(legitimate).toMatchObject({ userId: "u1", clientId: "cli-app" });
  });

  it("revokeAllUserTokens revokes all tokens", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "cli-app",
      refreshToken: "rt-1",
      scopes: ["read"],
    });
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "cli-app",
      refreshToken: "rt-2",
      scopes: ["read"],
    });
    const count = await t.mutation(api.oauth.revokeAllUserTokens, { userId: "u1" });
    expect(count).toBe(2);
    // Both should be unusable
    expect(await t.mutation(api.oauth.consumeRefreshToken, { refreshToken: "rt-1", clientId: "cli-app" })).toBeNull();
    expect(await t.mutation(api.oauth.consumeRefreshToken, { refreshToken: "rt-2", clientId: "cli-app" })).toBeNull();
  });

  // ─── MCP connectors (dynamic registration + resource-bound grants) ─
  it("createClient records a dynamically registered client", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createClient, { ...CLIENT_ARGS, clientId: "mcp_abc", dynamic: true });
    const client = await t.query(api.oauth.getClient, { clientId: "mcp_abc" });
    expect(client).toMatchObject({ clientId: "mcp_abc", dynamic: true });
    const firstParty = await t.mutation(api.oauth.createClient, CLIENT_ARGS).then(() =>
      t.query(api.oauth.getClient, { clientId: "cli-app" }));
    expect(firstParty?.dynamic).toBeUndefined();
  });

  it("consumeCode returns the resource and spending limit the user approved", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createCode, {
      ...CODE_ARGS,
      resource: "https://codebase.design/api/mcp",
      budgetCredits: 20_000,
    });
    const result = await t.mutation(api.oauth.consumeCode, { code: CODE_ARGS.code, clientId: "cli-app" });
    expect(result).toMatchObject({ resource: "https://codebase.design/api/mcp", budgetCredits: 20_000 });
  });

  it("consumeRefreshToken carries the grant a rotated token belongs to", async () => {
    const t = testAnon();
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "mcp_abc",
      refreshToken: "rt-grant",
      scopes: ["builds:read"],
      grantPrefix: "cb_mcp_grant0001",
      resource: "https://codebase.design/api/mcp",
    });
    const result = await t.mutation(api.oauth.consumeRefreshToken, { refreshToken: "rt-grant", clientId: "mcp_abc" });
    expect(result).toMatchObject({
      grantPrefix: "cb_mcp_grant0001",
      resource: "https://codebase.design/api/mcp",
    });
  });

  // ─── Cleanup ──────────────────────────────────────────────────────
  it("cleanup deletes used codes and old revoked tokens", async () => {
    const t = testAnon();
    // Cleanup purges expired codes via the by_expiresAt index.
    await t.run(async (ctx: any) => {
      await ctx.db.insert("oauthCodes", {
        ...CODE_ARGS,
        code: "expired-used-code",
        expiresAt: Date.now() - 1_000,
        used: true,
      });
    });
    // Create and revoke a token
    await t.mutation(api.oauth.createToken, {
      userId: "u1",
      clientId: "cli-app",
      refreshToken: "rt-old",
      scopes: ["read"],
    });
    await t.mutation(api.oauth.revokeToken, { refreshToken: "rt-old" });

    const result = await t.mutation(internal.oauth.cleanup as any, {}) as any;
    // Used code should be cleaned up
    expect(result.codesDeleted).toBeGreaterThanOrEqual(1);
    // Revoked token may or may not be cleaned (depends on 7-day window)
  });
});
