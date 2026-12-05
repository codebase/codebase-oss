import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

const KEY = {
  userId: "owner-1",
  keyHash: "hash-1",
  prefix: "cb_live_aaaa",
  name: "Agent",
  scopes: ["builds:write"],
  environment: "live" as const,
  expiresAt: null,
  createdAt: 1,
};

async function keyByPrefix(t: ReturnType<typeof testAs>, prefix = KEY.prefix) {
  return await t.query(internal.apiKeys.getByHash, { keyHash: prefix === KEY.prefix ? KEY.keyHash : "hash-2" });
}

async function seedCheapModel(t: ReturnType<typeof testAs>) {
  await t.mutation(internal.plans.seed as any, {});
  await t.mutation(api.modelPricing.upsert, {
    modelId: "cheap-model",
    provider: "test",
    inputCostPerMtok: 0.10,
    outputCostPerMtok: 0.40,
    isCheap: true,
    isFree: false,
  });
  await t.mutation(internal.credits.ensureUser, { userId: KEY.userId });
}

describe("apiKeys spending budget", () => {
  it("stores an owner-set budget with zeroed usage counters", async () => {
    const t = testAs(KEY.userId);
    await t.mutation(internal.apiKeys.create, { ...KEY, budgetCredits: 500 });
    const key = await keyByPrefix(t);
    expect(key).toMatchObject({ budgetCredits: 500, creditsSpent: 0, buildCount: 0 });
  });

  it("treats an omitted budget as unlimited", async () => {
    const t = testAs(KEY.userId);
    await t.mutation(internal.apiKeys.create, KEY);
    const key = await keyByPrefix(t);
    expect(key?.budgetCredits ?? null).toBeNull();
  });

  it("rejects a negative or fractional budget", async () => {
    const t = testAs(KEY.userId);
    await expect(t.mutation(internal.apiKeys.create, { ...KEY, budgetCredits: -1 })).rejects.toThrow(/budget/i);
    await expect(t.mutation(internal.apiKeys.create, { ...KEY, budgetCredits: 1.5 })).rejects.toThrow(/budget/i);
  });

  it("lets only the owner change or clear a budget", async () => {
    const t = testAs(KEY.userId);
    await t.mutation(internal.apiKeys.create, { ...KEY, budgetCredits: 100 });

    expect(await t.mutation(internal.apiKeys.setBudget, {
      userId: "someone-else", prefix: KEY.prefix, budgetCredits: 999,
    })).toBeNull();
    expect((await keyByPrefix(t))?.budgetCredits).toBe(100);

    expect(await t.mutation(internal.apiKeys.setBudget, {
      userId: KEY.userId, prefix: KEY.prefix, budgetCredits: 250,
    })).toMatchObject({ budgetCredits: 250 });
    expect((await keyByPrefix(t))?.budgetCredits).toBe(250);

    await t.mutation(internal.apiKeys.setBudget, { userId: KEY.userId, prefix: KEY.prefix, budgetCredits: null });
    expect((await keyByPrefix(t))?.budgetCredits).toBeNull();
  });

  it("refuses to edit the budget of a revoked key", async () => {
    const t = testAs(KEY.userId);
    await t.mutation(internal.apiKeys.create, { ...KEY, budgetCredits: 100 });
    await t.mutation(internal.apiKeys.revoke, { userId: KEY.userId, prefix: KEY.prefix });
    expect(await t.mutation(internal.apiKeys.setBudget, {
      userId: KEY.userId, prefix: KEY.prefix, budgetCredits: 500,
    })).toBeNull();
  });

  it("counts builds started with the key", async () => {
    const t = testAs(KEY.userId);
    await t.mutation(internal.apiKeys.create, KEY);
    await t.mutation(internal.apiKeys.recordBuild, { prefix: KEY.prefix });
    await t.mutation(internal.apiKeys.recordBuild, { prefix: KEY.prefix });
    const key = await keyByPrefix(t);
    expect(key?.buildCount).toBe(2);
    expect(key?.lastBuildAt).toEqual(expect.any(Number));
  });

  it("attributes a build debit to the key that started it", async () => {
    const t = testAs(KEY.userId);
    await seedCheapModel(t);
    await t.mutation(internal.apiKeys.create, { ...KEY, budgetCredits: 5000 });

    const result = await t.mutation(internal.credits.debitCredits, {
      userId: KEY.userId,
      model: "cheap-model",
      inputTokens: 10_000,
      outputTokens: 10_000,
      apiKeyPrefix: KEY.prefix,
    });
    expect(result.creditsCharged).toBeGreaterThan(0);
    expect((await keyByPrefix(t))?.creditsSpent).toBe(result.creditsCharged);

    const second = await t.mutation(internal.credits.debitCredits, {
      userId: KEY.userId,
      model: "cheap-model",
      inputTokens: 10_000,
      outputTokens: 10_000,
      apiKeyPrefix: KEY.prefix,
    });
    expect((await keyByPrefix(t))?.creditsSpent).toBe(result.creditsCharged + second.creditsCharged);
    // The backend's in-flight budget ledger adopts this total instead of
    // guessing whether a later key read already includes the charge.
    expect(result.apiKeyCreditsSpent).toBe(result.creditsCharged);
    expect(second.apiKeyCreditsSpent).toBe(result.creditsCharged + second.creditsCharged);
  });

  it("does not attribute waived usage or another account's debit to the key", async () => {
    const t = testAs(KEY.userId);
    await seedCheapModel(t);
    await t.mutation(internal.credits.ensureUser, { userId: "other-user" });
    await t.mutation(internal.apiKeys.create, KEY);

    await t.mutation(internal.credits.debitCredits, {
      userId: KEY.userId,
      model: "cheap-model",
      inputTokens: 10_000,
      outputTokens: 10_000,
      chargeCredits: false,
      apiKeyPrefix: KEY.prefix,
    });
    await t.mutation(internal.credits.debitCredits, {
      userId: "other-user",
      model: "cheap-model",
      inputTokens: 10_000,
      outputTokens: 10_000,
      apiKeyPrefix: KEY.prefix,
    });
    expect((await keyByPrefix(t))?.creditsSpent ?? 0).toBe(0);
  });
});

describe("apiKeys connected-app grants", () => {
  it("getByPrefix returns a grant row with its OAuth client", async () => {
    const t = testAs(KEY.userId);
    await t.mutation(internal.apiKeys.create, {
      ...KEY, prefix: "cb_mcp_grant0001", keyHash: "grant-hash", oauthClientId: "mcp_abc", budgetCredits: 20_000,
    });
    const grant = await t.query(internal.apiKeys.getByPrefix, { prefix: "cb_mcp_grant0001" });
    expect(grant).toMatchObject({ oauthClientId: "mcp_abc", budgetCredits: 20_000, revokedAt: null });
    expect(await t.query(internal.apiKeys.getByPrefix, { prefix: "cb_mcp_missing00" })).toBeNull();
  });
});
