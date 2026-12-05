/**
 * B5 regression: accountSettings.get must only ever return the *caller's own*
 * profile/billing/PII. Reading by an arbitrary externalId previously leaked
 * plan, credits, email, wallet address and Stripe linkage for any user.
 */
import { convexTest } from "convex-test";
import { describe, it, expect } from "vitest";
import schema from "../schema";
import { api } from "../_generated/api";
import { asUser } from "./helpers/identity";

describe("accountSettings.get is token-bound (B5)", () => {
  it("returns the caller's own settings, ignoring the externalId arg", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.users.getOrCreate, { externalId: "me@test.io", email: "me@test.io" });
    await t.mutation(api.users.getOrCreate, { externalId: "victim@test.io", email: "victim@test.io" });

    // Authenticated as me, but asking for the victim's id.
    const result = await asUser(t, "me@test.io").query(api.accountSettings.get, {
      externalId: "victim@test.io",
    });
    expect(result.user.externalId).toBe("me@test.io");
    expect(result.user.email).not.toBe("victim@test.io");
  });

  // An unauthenticated read does not throw: AppLayout/UserMenu call this query
  // on every render, including for logged-out and still-authenticating users,
  // where a throw would break the whole page. It returns the empty-defaults
  // payload instead — the client `externalId` arg is ignored, so the B5 IDOR
  // stays closed either way. That is what this asserts.
  it("returns empty defaults — not the target's data — for an unauthenticated read", async () => {
    const t = convexTest({ schema } as any);
    await t.mutation(api.users.getOrCreate, { externalId: "victim@test.io", email: "victim@test.io" });

    const result: any = await t.query(api.accountSettings.get, { externalId: "victim@test.io" });

    expect(result?.user?.email).not.toBe("victim@test.io");
    expect(result?.user?.externalId).not.toBe("victim@test.io");
    expect(JSON.stringify(result ?? {})).not.toContain("victim@test.io");
  });
});
