/**
 * Dynamically registered connector clients (RFC 7591) that never completed
 * an authorization — no grant within 24 hours — are deleted by an hourly
 * cron. Anything that did connect, first-party clients, and registrations
 * still inside the window are kept.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const HOUR = 60 * 60 * 1000;

async function seedClient(t: ReturnType<typeof testAnon>, clientId: string, ageMs: number, dynamic = true) {
  await t.run(async (ctx: any) => {
    await ctx.db.insert("oauthClients", {
      clientId,
      name: clientId,
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
      scopes: ["builds:read"],
      createdAt: Date.now() - ageMs,
      ...(dynamic ? { dynamic: true } : {}),
    });
  });
}

async function seedGrant(t: ReturnType<typeof testAnon>, clientId: string, revokedAt: number | null = null) {
  await t.run(async (ctx: any) => {
    await ctx.db.insert("apiKeys", {
      userId: "u1",
      keyHash: `hash-${clientId}`,
      prefix: `cb_mcp_${clientId}`.slice(0, 16),
      name: clientId,
      scopes: ["builds:read"],
      environment: "live",
      createdAt: Date.now() - 30 * HOUR,
      revokedAt,
      oauthClientId: clientId,
    });
  });
}

async function clientIds(t: ReturnType<typeof testAnon>) {
  const clients = await t.query(internal.oauth.listClients, {});
  return clients.map((c: any) => c.clientId).sort();
}

describe("oauth.pruneAbandonedClients", () => {
  it("deletes only dynamic clients older than 24h that never got a grant", async () => {
    const t = testAnon();
    await seedClient(t, "mcp_abandoned", 25 * HOUR);
    await seedClient(t, "mcp_connected", 25 * HOUR);
    await seedGrant(t, "mcp_connected");
    await seedClient(t, "mcp_revoked", 25 * HOUR);
    await seedGrant(t, "mcp_revoked", Date.now() - HOUR);
    await seedClient(t, "mcp_recent", 23 * HOUR);
    await seedClient(t, "codebase-cli", 1000 * HOUR, false);

    const result = await t.mutation(internal.oauth.pruneAbandonedClients, {});

    expect(result).toEqual({ deleted: 1 });
    expect(await clientIds(t)).toEqual(["codebase-cli", "mcp_connected", "mcp_recent", "mcp_revoked"]);
  });

  it("is a no-op when nothing is abandoned", async () => {
    const t = testAnon();
    await seedClient(t, "mcp_recent", HOUR);
    expect(await t.mutation(internal.oauth.pruneAbandonedClients, {})).toEqual({ deleted: 0 });
  });

  it("runs from the hourly cron", () => {
    const source = readFileSync(new URL("../crons.ts", import.meta.url), "utf8");
    expect(source).toContain("internal.oauth.pruneAbandonedClients");
  });
});
