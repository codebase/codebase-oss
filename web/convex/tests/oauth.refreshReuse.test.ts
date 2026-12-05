/**
 * Refresh-token reuse detection for connector grants (OAuth 2.1, RFC 9700
 * §4.14.2): presenting a refresh token that was already rotated means two
 * parties hold the grant, so the whole grant is revoked — its key row (which
 * every access token is checked against) and every refresh token under it.
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const GRANT = "cb_mcp_grant0001";
const CLIENT = "mcp_abc";

async function seedGrant(t: ReturnType<typeof testAnon>) {
  await t.mutation(internal.apiKeys.create, {
    userId: "u1",
    keyHash: "grant-hash",
    prefix: GRANT,
    name: "Claude",
    scopes: ["builds:read", "builds:write"],
    environment: "live",
    expiresAt: null,
    createdAt: Date.now(),
    budgetCredits: 20_000,
    oauthClientId: CLIENT,
  });
}

function token(refreshToken: string, grantPrefix = GRANT) {
  return {
    userId: "u1",
    clientId: CLIENT,
    refreshToken,
    scopes: ["builds:read"],
    grantPrefix,
    resource: "https://codebase.design/api/mcp",
  };
}

describe("connector refresh-token reuse", () => {
  it("rotating A to B then presenting A revokes the grant and B", async () => {
    const t = testAnon();
    await seedGrant(t);
    await t.mutation(internal.oauth.createToken, token("rt-A"));
    const rotated = await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-A", clientId: CLIENT });
    expect(rotated).toMatchObject({ grantPrefix: GRANT });
    await t.mutation(internal.oauth.createToken, token("rt-B"));

    const reused = await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-A", clientId: CLIENT });
    expect(reused).toEqual({ reused: true });

    const grant = await t.query(internal.apiKeys.getByPrefix, { prefix: GRANT });
    expect(grant?.revokedAt).toEqual(expect.any(Number));
    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-B", clientId: CLIENT })).toBeNull();
  });

  it("leaves other grants of the same client alone", async () => {
    const t = testAnon();
    await seedGrant(t);
    await t.mutation(internal.oauth.createToken, token("rt-A"));
    await t.mutation(internal.oauth.createToken, token("rt-other", "cb_mcp_grant0002"));
    await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-A", clientId: CLIENT });
    await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-A", clientId: CLIENT });

    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-other", clientId: CLIENT }))
      .toMatchObject({ grantPrefix: "cb_mcp_grant0002" });
  });

  it("a token revoked without rotation is simply refused", async () => {
    const t = testAnon();
    await seedGrant(t);
    await t.mutation(internal.oauth.createToken, token("rt-A"));
    await t.mutation(internal.oauth.revokeToken, { refreshToken: "rt-A" });

    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-A", clientId: CLIENT })).toBeNull();
    expect((await t.query(internal.apiKeys.getByPrefix, { prefix: GRANT }))?.revokedAt).toBeNull();
  });

  it("another client presenting a rotated token revokes nothing", async () => {
    const t = testAnon();
    await seedGrant(t);
    await t.mutation(internal.oauth.createToken, token("rt-A"));
    await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-A", clientId: CLIENT });

    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-A", clientId: "mcp_other" })).toBeNull();
    expect((await t.query(internal.apiKeys.getByPrefix, { prefix: GRANT }))?.revokedAt).toBeNull();
  });

  it("first-party rotated tokens are refused without a grant to revoke", async () => {
    const t = testAnon();
    await t.mutation(internal.oauth.createToken, { userId: "u1", clientId: "codebase-cli", refreshToken: "rt-cli", scopes: ["inference"] });
    await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-cli", clientId: "codebase-cli" });
    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-cli", clientId: "codebase-cli" })).toBeNull();
  });
});
