/**
 * Refresh tokens are stored as sha256 hashes: a database read must not yield
 * a usable credential. Legacy plaintext rows keep working until they expire
 * and are re-keyed by hash when rotated. Rotated tokens outlive the 7-day
 * revoked sweep so replay detection still fires for 30 days.
 */
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;
const tok = (refreshToken: string) => ({ userId: "u1", clientId: "cli", refreshToken, scopes: ["read"] });

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function rows(t: ReturnType<typeof testAnon>) {
  return await t.run(async (ctx) => ctx.db.query("oauthTokens").collect());
}

describe("hashed refresh tokens", () => {
  it("stores only the hash of a new refresh token", async () => {
    const t = testAnon();
    await t.mutation(internal.oauth.createToken, tok("rt-secret"));
    const [row] = await rows(t);
    expect(row!.refreshToken).toBeUndefined();
    expect(row!.refreshTokenHash).toBe(await sha256Hex("rt-secret"));
  });

  it("consumes, inspects and revokes by the raw token", async () => {
    const t = testAnon();
    await t.mutation(internal.oauth.createToken, tok("rt-a"));
    const meta = await t.query(internal.oauth.getRefreshTokenMetadata, { refreshToken: "rt-a" });
    expect(meta).toMatchObject({ userId: "u1", clientId: "cli", revoked: false });
    const consumed = await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-a", clientId: "cli" });
    expect(consumed).toMatchObject({ userId: "u1" });

    await t.mutation(internal.oauth.createToken, tok("rt-b"));
    await t.mutation(internal.oauth.revokeToken, { refreshToken: "rt-b" });
    expect(await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-b", clientId: "cli" })).toBeNull();
  });

  it("still accepts a legacy plaintext row and re-keys it by hash on rotation", async () => {
    const t = testAnon();
    await t.run(async (ctx) => {
      await ctx.db.insert("oauthTokens", {
        userId: "u1", clientId: "cli", refreshToken: "rt-legacy", scopes: ["read"],
        expiresAt: Date.now() + DAY, revoked: false, createdAt: Date.now(),
      });
    });
    const consumed = await t.mutation(internal.oauth.consumeRefreshToken, { refreshToken: "rt-legacy", clientId: "cli" });
    expect(consumed).toMatchObject({ userId: "u1" });
    const [row] = await rows(t);
    expect(row!.refreshToken).toBeUndefined();
    expect(row!.refreshTokenHash).toBe(await sha256Hex("rt-legacy"));
    expect(row!.rotatedAt).toBeTypeOf("number");
  });

  it("keeps rotated tokens for 30 days so a replay is still detected", async () => {
    const t = testAnon();
    const now = Date.now();
    await t.run(async (ctx) => {
      // Rotated 10 days ago, created 12 days ago — past the 7-day revoked sweep.
      await ctx.db.insert("oauthTokens", {
        userId: "u1", clientId: "cli", refreshTokenHash: "h-recent", scopes: [], expiresAt: now + DAY,
        revoked: true, createdAt: now - 12 * DAY, rotatedAt: now - 10 * DAY,
      });
      // Rotated 31 days ago — safe to delete.
      await ctx.db.insert("oauthTokens", {
        userId: "u1", clientId: "cli", refreshTokenHash: "h-old", scopes: [], expiresAt: now + DAY,
        revoked: true, createdAt: now - 32 * DAY, rotatedAt: now - 31 * DAY,
      });
      // Expired yesterday but rotated recently — also kept.
      await ctx.db.insert("oauthTokens", {
        userId: "u1", clientId: "cli", refreshTokenHash: "h-expired", scopes: [], expiresAt: now - DAY,
        revoked: true, createdAt: now - 31 * DAY, rotatedAt: now - 2 * DAY,
      });
      // Plain revoked (never rotated), old — deleted as before.
      await ctx.db.insert("oauthTokens", {
        userId: "u1", clientId: "cli", refreshTokenHash: "h-revoked", scopes: [], expiresAt: now + DAY,
        revoked: true, createdAt: now - 8 * DAY,
      });
    });
    await t.mutation(internal.oauth.cleanup, {});
    const left = (await rows(t)).map((r) => r.refreshTokenHash).sort();
    expect(left).toEqual(["h-expired", "h-recent"]);
  });
});
