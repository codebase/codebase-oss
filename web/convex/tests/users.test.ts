import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { asUser } from "./helpers/identity";
import { modules } from "./test.setup";

describe("users", () => {
  const ct = () => convexTest({ schema, modules } as any);

  it("getOrCreate creates user and default preferences", async () => {
    const t = ct();
    const userId = await t.mutation(api.users.getOrCreate, {
      externalId: "ext-1",
      name: "Alice",
      email: "alice@test.com",
    });
    expect(userId).toBeDefined();

    const user = await asUser(t, "ext-1").query(api.users.getByExternalId, { externalId: "ext-1" });
    expect(user).toMatchObject({ name: "Alice", email: "alice@test.com" });

    // Default preferences should be created
    const prefs = await t.query(api.preferences.get, { userId });
    expect(prefs).toMatchObject({
      theme: "dark",
      language: "en",
      chatPosition: "left",
      rtl: false,
      sidebarCollapsed: false,
    });
  });

  it("getOrCreate is idempotent — returns same ID", async () => {
    const t = ct();
    const first = await t.mutation(api.users.getOrCreate, {
      externalId: "ext-1",
      name: "Alice",
    });
    const second = await t.mutation(api.users.getOrCreate, {
      externalId: "ext-1",
      name: "Alice",
    });
    expect(first).toBe(second);
  });

  it("getOrCreate updates name/email if changed", async () => {
    const t = ct();
    await t.mutation(api.users.getOrCreate, {
      externalId: "ext-1",
      name: "Alice",
      email: "alice@test.com",
    });
    await t.mutation(api.users.getOrCreate, {
      externalId: "ext-1",
      name: "Alice Updated",
      email: "new@test.com",
    });
    const user = await asUser(t, "ext-1").query(api.users.getByExternalId, { externalId: "ext-1" });
    expect(user!.name).toBe("Alice Updated");
    expect(user!.email).toBe("new@test.com");
  });

  it("getByExternalId returns null for an authenticated caller with no row", async () => {
    const t = ct();
    const user = await asUser(t, "nope").query(api.users.getByExternalId, { externalId: "nope" });
    expect(user).toBeNull();
  });

  // getByExternalId does not throw for a non-owner — it returns the redacted
  // publicUserView so community surfaces can render a name/avatar. The security
  // property is that no PII crosses that boundary, which is what these assert.
  const PII_FIELDS = [
    "email",
    "externalId",
    "plan",
    "credits",
    "walletAddress",
    "stripeCustomerId",
    "matrixUserId",
  ];

  it("getByExternalId leaks no PII to an unauthenticated reader", async () => {
    const t = ct();
    await t.mutation(api.users.getOrCreate, { externalId: "victim", email: "victim@test.com" });
    const row: any = await t.query(api.users.getByExternalId, { externalId: "victim" });
    expect(row).not.toBeNull();
    for (const field of PII_FIELDS) expect(row).not.toHaveProperty(field);
  });

  it("getByExternalId leaks no PII to a mismatched caller identity", async () => {
    const t = ct();
    await t.mutation(api.users.getOrCreate, { externalId: "me", email: "me@test.com" });
    await t.mutation(api.users.getOrCreate, { externalId: "victim", email: "victim@test.com" });
    const row: any = await asUser(t, "me").query(api.users.getByExternalId, { externalId: "victim" });
    for (const field of PII_FIELDS) expect(row).not.toHaveProperty(field);
  });

  it("getByExternalId returns the full row to the owner", async () => {
    const t = ct();
    await t.mutation(api.users.getOrCreate, { externalId: "me", email: "me@test.com" });
    const row: any = await asUser(t, "me").query(api.users.getByExternalId, { externalId: "me" });
    expect(row.email).toBe("me@test.com");
    expect(row.externalId).toBe("me");
  });

  it("getByExternalIdInternal resolves arbitrary rows for trusted callers", async () => {
    const t = ct();
    await t.mutation(api.users.getOrCreate, {
      externalId: "victim",
      name: "Victim",
      email: "victim@test.com",
    });
    const user = await t.query(internal.users.getByExternalIdInternal, {
      externalId: "victim",
    });
    expect(user).toMatchObject({ name: "Victim", email: "victim@test.com" });
  });

  it("get returns user by Convex ID", async () => {
    const t = ct();
    const userId = await t.mutation(api.users.getOrCreate, {
      externalId: "ext-1",
      name: "Bob",
    });
    const user = await t.query(api.users.get, { id: userId });
    expect(user!.name).toBe("Bob");
  });

  describe("claimSubscriptionEvent (T1.8 ordering)", () => {
    it("accepts events in order and rejects one older than the last applied", async () => {
      const t = ct();
      await t.mutation(api.users.getOrCreate, { externalId: "ext-1", name: "Alice" });

      expect(await t.mutation(internal.users.claimSubscriptionEvent, {
        externalId: "ext-1", eventCreated: 1_000,
      })).toEqual({ stale: false });
      expect(await t.mutation(internal.users.claimSubscriptionEvent, {
        externalId: "ext-1", eventCreated: 1_500,
      })).toEqual({ stale: false });
      // A delayed delivery of an event that Stripe emitted BEFORE the last one.
      expect(await t.mutation(internal.users.claimSubscriptionEvent, {
        externalId: "ext-1", eventCreated: 1_200,
      })).toEqual({ stale: true, lastApplied: 1_500 });
      // Same second: order is unknowable, let it through.
      expect(await t.mutation(internal.users.claimSubscriptionEvent, {
        externalId: "ext-1", eventCreated: 1_500,
      })).toEqual({ stale: false });
    });

    it("reports an unknown user without claiming anything", async () => {
      const t = ct();
      expect(await t.mutation(internal.users.claimSubscriptionEvent, {
        externalId: "nobody", eventCreated: 1_000,
      })).toEqual({ stale: false, unknownUser: true });
    });
  });
});
