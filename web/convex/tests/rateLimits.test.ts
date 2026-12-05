import { describe, it, expect } from "vitest";
import { testAnon, testAs } from "./auth.helpers";
import { api, internal } from "../_generated/api";
import { refill } from "../rateLimits";

describe("rateLimits", () => {
  const CHECK_ARGS = {
    userId: "u1",
    scope: "test",
    capacity: 5,
    refillPerWindow: 5,
    windowMs: 60_000,
  };

  it("allows requests up to capacity", async () => {
    const t = testAnon();
    for (let i = 0; i < 5; i++) {
      const result = await t.mutation(internal.rateLimits.check, CHECK_ARGS);
      expect(result.allowed).toBe(true);
    }
  });

  it("denies after capacity is exhausted", async () => {
    const t = testAnon();
    for (let i = 0; i < 5; i++) {
      await t.mutation(internal.rateLimits.check, CHECK_ARGS);
    }
    const denied = await t.mutation(internal.rateLimits.check, CHECK_ARGS);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
  });

  it("creates a rateLimitAudits row on denial", async () => {
    const t = testAnon();
    for (let i = 0; i < 6; i++) {
      await t.mutation(internal.rateLimits.check, CHECK_ARGS);
    }
    const audits = await t.run(async (ctx: any) =>
      ctx.db.query("rateLimitAudits").collect(),
    );
    expect(audits.length).toBeGreaterThanOrEqual(1);
    expect(audits[0].userId).toBe("u1");
    expect(audits[0].scope).toBe("test");
  });

  it("separate scopes have independent buckets", async () => {
    const t = testAnon();
    for (let i = 0; i < 5; i++) {
      await t.mutation(internal.rateLimits.check, CHECK_ARGS);
    }
    // Different scope should still be allowed
    const result = await t.mutation(internal.rateLimits.check, {
      ...CHECK_ARGS,
      scope: "other",
    });
    expect(result.allowed).toBe(true);
  });

  it("getBucket returns the stored bucket state", async () => {
    const t = testAnon();
    await t.mutation(internal.rateLimits.check, CHECK_ARGS);
    const bucket = await t.query(internal.rateLimits.getBucket, {
      userId: "u1",
      scope: "test",
    });
    expect(bucket).toBeDefined();
    expect(bucket!.tokens).toBe(4); // capacity 5 minus 1 consumed
  });

  it("usageSummary normalizes account ids and aggregates denials by scope", async () => {
    // usageSummary is owner-only, so the harness must carry the caller's
    // identity and their `users` row must exist for the guard to resolve.
    const t = testAs("acct-1");
    await t.mutation(api.users.getOrCreate, { externalId: "acct-1", name: "Acct 1" });
    const userId = "u:acct-1";

    for (let i = 0; i < 6; i++) {
      await t.mutation(internal.rateLimits.check, {
        ...CHECK_ARGS,
        userId,
        scope: "chat.send",
      });
    }

    await t.mutation(internal.rateLimits.check, {
      ...CHECK_ARGS,
      userId,
      scope: "publish",
    });

    const summary = await t.query(api.rateLimits.usageSummary, {
      userId: "acct-1",
      windowMs: 24 * 60 * 60 * 1000,
    });

    expect(summary.bucketUserId).toBe(userId);
    expect(summary.summary.trackedScopes).toBe(2);
    expect(summary.summary.scopesWithDenials).toBe(1);
    expect(summary.summary.deniedCount).toBeGreaterThanOrEqual(1);

    const chatScope = summary.scopes.find((scope) => scope.scope === "chat.send");
    const publishScope = summary.scopes.find((scope) => scope.scope === "publish");

    expect(chatScope).toBeDefined();
    expect(chatScope!.deniedCount).toBeGreaterThanOrEqual(1);
    expect(chatScope!.availableTokens).toBeGreaterThanOrEqual(0);
    expect(publishScope?.deniedCount).toBe(0);
  });

  it("usageSummary rejects an unauthenticated caller", async () => {
    await expect(
      testAnon().query(api.rateLimits.usageSummary, { userId: "acct-1" }),
    ).rejects.toThrow(/Unauthenticated/);
  });

  it("usageSummary rejects reading another account's usage", async () => {
    const t = testAs("acct-1");
    await t.mutation(api.users.getOrCreate, { externalId: "acct-1", name: "Acct 1" });
    await expect(
      t.query(api.rateLimits.usageSummary, { userId: "acct-2" }),
    ).rejects.toThrow(/does not match the supplied user id/);
  });
});

describe("refill (pure function)", () => {
  it("refills tokens over time up to capacity", () => {
    const result = refill(0, 10, 10, 60_000, 0, 60_000);
    expect(result).toBe(10);
  });

  it("does not exceed capacity", () => {
    const result = refill(8, 10, 10, 60_000, 0, 120_000);
    expect(result).toBe(10);
  });

  it("returns current tokens when no time elapsed", () => {
    const result = refill(3, 10, 10, 60_000, 1000, 1000);
    expect(result).toBe(3);
  });

  it("handles zero refill rate", () => {
    const result = refill(0, 10, 0, 60_000, 0, 60_000);
    expect(result).toBe(0);
  });
});
