/**
 * B1/B2 regression: admin authorization must come from the verified token
 * identity, never from a client-supplied `callerExternalId` argument.
 *
 * Before the Convex auth bridge, any caller could pass a known admin's
 * externalId and impersonate them. These tests prove that hole is closed:
 * the arg is ignored, and only the token subject decides.
 */
import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api } from "../_generated/api";
import { asUser } from "./helpers/identity";
import { TEST_BOOTSTRAP_TOKEN } from "./auth.helpers";

async function seedFounder(t: any, externalId = "founder") {
  await t.mutation(api.users.getOrCreate, { externalId, email: "founder@test.io" });
  await asUser(t, externalId).mutation(api.admin.auth.assignRole, {
    targetExternalId: externalId,
    role: "founder",
    bootstrapToken: TEST_BOOTSTRAP_TOKEN,
  });
  return externalId;
}

describe("admin identity is token-bound (B1/B2)", () => {
  it("rejects an unauthenticated caller even if it claims an admin externalId", async () => {
    const t = convexTest({ schema } as any);
    await seedFounder(t, "real-founder");
    // No identity on `t`; the spoofed arg must NOT grant access.
    await expect(
      t.query(api.admin.users.summary, { callerExternalId: "real-founder" }),
    ).rejects.toThrow();
  });

  it("rejects a non-admin token even when it spoofs an admin's externalId arg", async () => {
    const t = convexTest({ schema } as any);
    await seedFounder(t, "real-founder");
    await t.mutation(api.users.getOrCreate, { externalId: "attacker", email: "a@evil.io" });
    // Authenticated as the attacker, but passing the founder's id as the arg.
    await expect(
      asUser(t, "attacker").query(api.admin.users.summary, { callerExternalId: "real-founder" }),
    ).rejects.toThrow(/forbidden/);
  });

  it("allows a real admin token (arg ignored)", async () => {
    const t = convexTest({ schema } as any);
    const founder = await seedFounder(t);
    // Pass a bogus arg to prove it is ignored; identity is what counts.
    const summary = await asUser(t, founder).query(api.admin.users.summary, {
      callerExternalId: "someone-else-entirely",
    });
    expect(summary).toBeTruthy();
  });

  it("me returns the caller's own role from the token, not the arg", async () => {
    const t = convexTest({ schema } as any);
    const founder = await seedFounder(t);
    await t.mutation(api.users.getOrCreate, { externalId: "plain-user", email: "p@test.io" });

    // A plain user asking about themselves, even while claiming the founder id.
    const asPlain = await asUser(t, "plain-user").query(api.admin.auth.me, {
      externalId: founder,
    });
    expect(asPlain.role).toBeNull();

    // The founder gets their real role.
    const asReal = await asUser(t, founder).query(api.admin.auth.me, {});
    expect(asReal.role).toBe("founder");
  });

  it("bootstrap self-promotion cannot be used to promote a different target", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.users.getOrCreate, { externalId: "attacker", email: "a@evil.io" });
    await t.mutation(api.users.getOrCreate, { externalId: "victim", email: "v@test.io" });
    // Attacker (authenticated) tries to make the victim — or rather themselves
    // via the victim's id — a founder. Caller != target must be rejected.
    await expect(
      asUser(t, "attacker").mutation(api.admin.auth.assignRole, {
        targetExternalId: "victim",
        role: "founder",
    bootstrapToken: TEST_BOOTSTRAP_TOKEN,
      }),
    ).rejects.toThrow(/self-promotion/);
  });
});
