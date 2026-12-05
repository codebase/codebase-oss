/**
 * Founder bootstrap (launch T0.7): on a fresh deployment, the first
 * authenticated user could self-promote to founder. The bootstrap now
 * requires the deploy-time FOUNDER_BOOTSTRAP_TOKEN.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { api } from "../_generated/api";
import schema from "../schema";
import { modules } from "./test.setup";

function harness(subject: string) {
  return convexTest({ schema, modules } as any).withIdentity({ subject });
}

describe("founder bootstrap token", () => {
  const original = process.env.FOUNDER_BOOTSTRAP_TOKEN;
  beforeEach(() => { process.env.FOUNDER_BOOTSTRAP_TOKEN = "deploy-secret-123"; });
  afterEach(() => {
    if (original === undefined) delete process.env.FOUNDER_BOOTSTRAP_TOKEN;
    else process.env.FOUNDER_BOOTSTRAP_TOKEN = original;
  });

  it("refuses self-promotion without the bootstrap token", async () => {
    const t = harness("first-signup");
    await t.mutation(api.users.getOrCreate, { externalId: "first-signup", email: "a@test.com" });
    await expect(t.mutation(api.admin.auth.assignRole, {
      targetExternalId: "first-signup",
      role: "founder",
    })).rejects.toThrow(/bootstrap token/i);
  });

  it("refuses a wrong token", async () => {
    const t = harness("first-signup");
    await t.mutation(api.users.getOrCreate, { externalId: "first-signup", email: "a@test.com" });
    await expect(t.mutation(api.admin.auth.assignRole, {
      targetExternalId: "first-signup",
      role: "founder",
      bootstrapToken: "guess",
    })).rejects.toThrow(/bootstrap token/i);
  });

  it("accepts the correct token exactly once", async () => {
    const base = convexTest({ schema, modules } as any);
    const t = base.withIdentity({ subject: "operator" });
    await t.mutation(api.users.getOrCreate, { externalId: "operator", email: "op@test.com" });
    await t.mutation(api.admin.auth.assignRole, {
      targetExternalId: "operator",
      role: "founder",
      bootstrapToken: "deploy-secret-123",
    });
    const me = await t.query(api.admin.auth.me, {});
    expect(me?.role).toBe("founder");

    // With a founder in place, the token no longer opens anything for others.
    const other = base.withIdentity({ subject: "second" });
    await other.mutation(api.users.getOrCreate, { externalId: "second", email: "b@test.com" });
    await expect(other.mutation(api.admin.auth.assignRole, {
      targetExternalId: "second",
      role: "founder",
      bootstrapToken: "deploy-secret-123",
    })).rejects.toThrow();
  });

  it("is closed entirely when no token is configured", async () => {
    delete process.env.FOUNDER_BOOTSTRAP_TOKEN;
    const t = harness("first-signup");
    await t.mutation(api.users.getOrCreate, { externalId: "first-signup", email: "a@test.com" });
    await expect(t.mutation(api.admin.auth.assignRole, {
      targetExternalId: "first-signup",
      role: "founder",
      bootstrapToken: "anything",
    })).rejects.toThrow(/not configured|bootstrap token/i);
  });
});
