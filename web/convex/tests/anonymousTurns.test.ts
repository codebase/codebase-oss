import { describe, it, expect } from "vitest";
import { internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

describe("anonymousTurns", () => {
  it("exposes no per-turn anonymous pool, only the one-free-build gate", async () => {
    const t = testAnon();
    await expect(t.mutation((internal.anonymousTurns as any).debit, { identifier: "ip-1" })).rejects.toThrow();
    await expect(t.query((internal.anonymousTurns as any).getRemaining, { identifier: "ip-1" })).rejects.toThrow();
  });
});

describe("anonymousTurns.canStartBuild — concurrent-tab gate", () => {
  it("allows the first canStartBuild and sets the in-flight marker", async () => {
    const t = testAnon();
    const first = await t.mutation(internal.anonymousTurns.canStartBuild, {
      identifier: "ip-concurrent",
    });
    expect(first).toEqual({ allowed: true, reason: "first-build" });

    // A second concurrent attempt must be rejected with the in-flight reason.
    const second = await t.mutation(internal.anonymousTurns.canStartBuild, {
      identifier: "ip-concurrent",
    });
    expect(second).toEqual({
      allowed: false,
      reason: "build-already-in-progress",
    });
  });

  it("markBuildFailed releases the in-flight marker so the user can retry", async () => {
    const t = testAnon();
    await t.mutation(internal.anonymousTurns.canStartBuild, { identifier: "ip-retry" });
    await t.mutation(internal.anonymousTurns.markBuildFailed, { identifier: "ip-retry" });

    // After failure, the user is allowed through again (failures don't
    // consume the free slot and they shouldn't have to wait out the TTL).
    const retry = await t.mutation(internal.anonymousTurns.canStartBuild, {
      identifier: "ip-retry",
    });
    expect(retry.allowed).toBe(true);
    expect(retry.reason).toBe("first-build");
  });

  it("markBuildCompleted blocks subsequent attempts with first-build-consumed", async () => {
    const t = testAnon();
    await t.mutation(internal.anonymousTurns.canStartBuild, { identifier: "ip-done" });
    await t.mutation(internal.anonymousTurns.markBuildCompleted, { identifier: "ip-done" });

    const again = await t.mutation(internal.anonymousTurns.canStartBuild, {
      identifier: "ip-done",
    });
    expect(again).toEqual({
      allowed: false,
      reason: "first-build-consumed",
    });
  });
});

describe("anonymousTurns.canStartBuild — per-IP daily cap", () => {
  const ipDay = { ipDayIdentifier: "ipday_net-1", ipDayLimit: 2 };

  it("admits only `ipDayLimit` new identities per network per day", async () => {
    const t = testAnon();
    const results = [];
    for (const identifier of ["anon_cookie-1", "anon_cookie-2", "anon_cookie-3"]) {
      results.push(await t.mutation(internal.anonymousTurns.canStartBuild, { identifier, ...ipDay }));
    }
    expect(results.map((r) => r.reason)).toEqual(["first-build", "first-build", "ip-daily-cap"]);
    expect(results.map((r) => r.allowed)).toEqual([true, true, false]);
    // A refused identity gets no row, so it cannot later pass as a retry.
    const again = await t.mutation(internal.anonymousTurns.canStartBuild, { identifier: "anon_cookie-3", ...ipDay });
    expect(again.reason).toBe("ip-daily-cap");
  });

  it("a retry by an identity that already started does not spend another slot", async () => {
    const t = testAnon();
    await t.mutation(internal.anonymousTurns.canStartBuild, { identifier: "anon_cookie-1", ...ipDay });
    await t.mutation(internal.anonymousTurns.markBuildFailed, { identifier: "anon_cookie-1" });
    const retry = await t.mutation(internal.anonymousTurns.canStartBuild, { identifier: "anon_cookie-1", ...ipDay });
    expect(retry.allowed).toBe(true);
    const second = await t.mutation(internal.anonymousTurns.canStartBuild, { identifier: "anon_cookie-2", ...ipDay });
    expect(second.allowed).toBe(true);
  });

  it("other networks and callers without an ip-day key are unaffected", async () => {
    const t = testAnon();
    const capped = await t.mutation(internal.anonymousTurns.canStartBuild, {
      identifier: "anon_a", ipDayIdentifier: "ipday_net-1", ipDayLimit: 0,
    });
    expect(capped.reason).toBe("ip-daily-cap");
    const otherNet = await t.mutation(internal.anonymousTurns.canStartBuild, {
      identifier: "anon_b", ipDayIdentifier: "ipday_net-2", ipDayLimit: 2,
    });
    expect(otherNet.allowed).toBe(true);
    const legacy = await t.mutation(internal.anonymousTurns.canStartBuild, { identifier: "anon_c" });
    expect(legacy.allowed).toBe(true);
  });
});
