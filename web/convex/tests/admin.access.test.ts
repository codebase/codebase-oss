import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, seedFounderWithBase, testAs } from "./auth.helpers";

const DAY = 24 * 60 * 60 * 1000;

async function seedKey(t: any, over: Record<string, unknown> = {}) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("apiKeys", {
      userId: "ext-admin",
      keyHash: "sha256-super-secret-hash",
      prefix: "cb_live_abcd",
      name: "CI deploy key",
      scopes: ["projects:read"],
      environment: "live",
      createdAt: Date.now(),
      ...over,
    }),
  );
}

describe("admin.access guards", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    for (const fn of [
      api.admin.access.apiKeys,
      api.admin.access.oauthClients,
      api.admin.access.shareTokens,
    ]) {
      await expect(t.query(fn as any, { callerExternalId: "ext-user" })).rejects.toThrow(
        /forbidden/,
      );
    }
  });
});

describe("admin.access.apiKeys", () => {
  it("never returns the key hash", async () => {
    const t = await seedFounder("ext-admin");
    await seedKey(t);
    const data = (await t.query(api.admin.access.apiKeys as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(data.rows).toHaveLength(1);
    expect(data.rows[0]).not.toHaveProperty("keyHash");
    expect(JSON.stringify(data)).not.toContain("super-secret-hash");
    expect(data.rows[0].prefix).toBe("cb_live_abcd");
  });

  it("hides revoked keys unless asked, and counts stale ones", async () => {
    const t = await seedFounder("ext-admin");
    await seedKey(t, { prefix: "live-1" });
    await seedKey(t, { prefix: "revoked-1", revokedAt: Date.now() });
    await seedKey(t, {
      prefix: "stale-1",
      createdAt: Date.now() - 200 * DAY,
      lastUsedAt: Date.now() - 120 * DAY,
    });

    const visible = (await t.query(api.admin.access.apiKeys as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(visible.rows.map((r: any) => r.prefix).sort()).toEqual(["live-1", "stale-1"]);
    expect(visible.stats.active).toBe(2);
    expect(visible.stats.stale).toBe(1);

    const all = (await t.query(api.admin.access.apiKeys as any, {
      callerExternalId: "ext-admin",
      includeRevoked: true,
    })) as any;
    expect(all.rows).toHaveLength(3);
  });

  it("finds a match that sits outside the default browse page", async () => {
    const t = await seedFounder("ext-admin");
    // 320 keys: the target is older than the 300-row default page, which is
    // exactly the case that used to report "no keys match that filter".
    await t.run(async (ctx: any) => {
      const base = Date.now();
      await ctx.db.insert("apiKeys", {
        userId: "ext-admin", keyHash: "h", prefix: "cb_live_target",
        name: "needle-key", scopes: [], environment: "live", createdAt: base,
      });
      for (let i = 0; i < 320; i++) {
        await ctx.db.insert("apiKeys", {
          userId: "ext-admin", keyHash: "h", prefix: `cb_live_${i}`,
          name: `filler-${i}`, scopes: [], environment: "test",
          createdAt: base + i + 1,
        });
      }
    });

    const browsed = (await t.query(api.admin.access.apiKeys as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(browsed.rows.some((r: any) => r.name === "needle-key")).toBe(false);

    const searched = (await t.query(api.admin.access.apiKeys as any, {
      callerExternalId: "ext-admin", search: "needle-key",
    })) as any;
    expect(searched.rows).toHaveLength(1);
    expect(searched.rows[0].prefix).toBe("cb_live_target");
    expect(searched.searched).toBe(true);
    // The whole table fit inside the search bound, so the answer is exhaustive.
    expect(searched.searchScanned).toBeLessThan(searched.searchBound);
  });

  it("matches on the owner's email, which lives on users and not on the key", async () => {
    const t = await seedFounder("ext-admin", "operator@example.com");
    await seedKey(t, { name: "unrelated" });

    const hit = (await t.query(api.admin.access.apiKeys as any, {
      callerExternalId: "ext-admin", search: "operator@example",
    })) as any;
    expect(hit.rows).toHaveLength(1);

    const miss = (await t.query(api.admin.access.apiKeys as any, {
      callerExternalId: "ext-admin", search: "someone-else@example",
    })) as any;
    expect(miss.rows).toHaveLength(0);
    expect(miss.searched).toBe(true);
  });

  it("revokes a key, audits it with the prefix not the hash, and is idempotent", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedKey(t);
    const args = { callerExternalId: "ext-admin", keyId: id, reason: "leaked in a public gist" };

    const first = (await t.mutation(api.admin.access.revokeApiKey as any, args)) as any;
    const second = (await t.mutation(api.admin.access.revokeApiKey as any, args)) as any;
    expect(first.changed).toBe(true);
    expect(second.changed).toBe(false);

    const audit = await t.run(async (ctx: any) => ctx.db.query("adminAuditLog").collect());
    const entries = audit.filter((a: any) => a.targetType === "apiKey");
    expect(entries).toHaveLength(1);
    expect(entries[0].reason).toBe("leaked in a public gist");
    expect(JSON.stringify(entries[0])).not.toContain("super-secret-hash");
    expect(entries[0].before.prefix).toBe("cb_live_abcd");
  });

  it("rejects a blank reason", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedKey(t);
    await expect(
      t.mutation(api.admin.access.revokeApiKey as any, {
        callerExternalId: "ext-admin",
        keyId: id,
        reason: " ",
      }),
    ).rejects.toThrow(/reason required/);
  });
});

describe("admin.access.oauthClients", () => {
  it("flags wildcard redirect URIs and counts only live tokens", async () => {
    const t = await seedFounder("ext-admin");
    await t.run(async (ctx: any) => {
      await ctx.db.insert("oauthClients", {
        clientId: "cli-1", name: "Agent CLI",
        redirectUris: ["http://localhost:*/cb"], scopes: ["projects:read"],
        createdAt: Date.now(),
      });
      await ctx.db.insert("oauthTokens", {
        userId: "u1", clientId: "cli-1", refreshToken: "rt-live",
        scopes: [], expiresAt: Date.now() + DAY, revoked: false, createdAt: Date.now(),
      });
      await ctx.db.insert("oauthTokens", {
        userId: "u2", clientId: "cli-1", refreshToken: "rt-dead",
        scopes: [], expiresAt: Date.now() + DAY, revoked: true, createdAt: Date.now(),
      });
    });

    const data = (await t.query(api.admin.access.oauthClients as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(data.misconfigured).toBe(1);
    expect(data.rows[0].wildcardRedirect).toBe(true);
    expect(data.rows[0].activeTokens).toBe(1);
    expect(data.rows[0].totalTokens).toBe(2);
    expect(data.rows[0].distinctUsers).toBe(1);
  });

  it("bulk revoke is founder-gated and flags rather than deletes", async () => {
    const { base, asFounder } = await seedFounderWithBase("ext-founder");
    const asAdmin = base.withIdentity({ subject: "ext-admin" });
    await asAdmin.mutation(api.users.getOrCreate, {
      externalId: "ext-admin", email: "a@test.com",
    });
    await asFounder.mutation(api.admin.auth.assignRole, {
      targetExternalId: "ext-admin", role: "admin",
    });
    await asFounder.run(async (ctx: any) => {
      await ctx.db.insert("oauthTokens", {
        userId: "u1", clientId: "cli-1", refreshToken: "rt-1",
        scopes: [], expiresAt: Date.now() + DAY, revoked: false, createdAt: Date.now(),
      });
    });

    await expect(
      asAdmin.mutation(api.admin.access.revokeOauthClientTokens as any, {
        callerExternalId: "ext-admin", clientId: "cli-1", reason: "compromised",
      }),
    ).rejects.toThrow(/founder role required/);

    const res = (await asFounder.mutation(api.admin.access.revokeOauthClientTokens as any, {
      callerExternalId: "ext-founder", clientId: "cli-1", reason: "compromised",
    })) as any;
    expect(res.revoked).toBe(1);

    // The row survives as evidence of what was cut off.
    const tokens = await asFounder.run(async (ctx: any) =>
      ctx.db.query("oauthTokens").collect(),
    );
    expect(tokens).toHaveLength(1);
    expect(tokens[0].revoked).toBe(true);
  });
});

describe("admin.access.shareTokens", () => {
  it("never returns the token hash and counts never-expiring links", async () => {
    const t = await seedFounder("ext-admin");
    await t.run(async (ctx: any) => {
      await ctx.db.insert("shareTokens", {
        tokenHash: "hmac-do-not-leak", workspaceId: "ws-1", sessionId: "s-1",
        createdBy: "ext-admin", role: "editor",
      });
      await ctx.db.insert("shareTokens", {
        tokenHash: "hmac-2", workspaceId: "ws-2", sessionId: "s-2",
        createdBy: "ext-admin", role: "viewer", expiresAt: Date.now() + DAY,
      });
    });

    const data = (await t.query(api.admin.access.shareTokens as any, {
      callerExternalId: "ext-admin",
    })) as any;

    expect(JSON.stringify(data)).not.toContain("hmac-do-not-leak");
    expect(data.stats.active).toBe(2);
    expect(data.stats.neverExpires).toBe(1);
    expect(data.stats.editors).toBe(1);
  });

  it("revokes a share link and audits the role it granted", async () => {
    const t = await seedFounder("ext-admin");
    const id = await t.run(async (ctx: any) =>
      ctx.db.insert("shareTokens", {
        tokenHash: "h", workspaceId: "ws-9", sessionId: "s-9",
        createdBy: "ext-admin", role: "editor",
      }),
    );

    await t.mutation(api.admin.access.revokeShareToken as any, {
      callerExternalId: "ext-admin", tokenId: id, reason: "link posted publicly",
    });

    const { token, audit } = await t.run(async (ctx: any) => ({
      token: await ctx.db.get(id),
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));
    expect(token.revokedAt).toBeGreaterThan(0);
    const entry = audit.find((a: any) => a.targetType === "shareToken");
    expect(entry.before.role).toBe("editor");
    expect(entry.reason).toBe("link posted publicly");
  });
});
