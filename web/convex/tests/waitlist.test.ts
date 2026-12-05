import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import * as waitlist from "../waitlist";
import { seedFounder, testAnon } from "./auth.helpers";

describe("waitlist", () => {
  it("join is reachable only from the backend", () => {
    const registered = waitlist.join as unknown as { isInternal?: boolean; isPublic?: boolean };
    expect(registered.isInternal).toBe(true);
    expect(registered.isPublic).toBeUndefined();
  });

  it("count is served from a counter row, including legacy rows written before it", async () => {
    const t = testAnon();
    // A row from before the counter existed.
    await t.run(async (ctx) => {
      await ctx.db.insert("waitlist", { email: "old@test.com", status: "confirmed", createdAt: Date.now() });
    });
    await t.mutation(internal.waitlist.join, { email: "A@Test.com" });
    await t.mutation(internal.waitlist.join, { email: "a@test.com" }); // dedupe
    await t.mutation(internal.waitlist.join, { email: "b@test.com" });

    expect(await t.query(api.waitlist.count, {})).toEqual({ total: 3, pending: 2, confirmed: 1, invited: 0 });
    const counter = await t.run(async (ctx) => ctx.db.query("waitlistCounts").collect());
    expect(counter).toHaveLength(1);
  });

  it("marking an entry invited moves it between counters", async () => {
    const t = await seedFounder("ext-admin");
    const { id } = await t.mutation(internal.waitlist.join, { email: "c@test.com" });
    await t.mutation(api.admin.invites.markInvited as any, {
      callerExternalId: "ext-admin", waitlistId: id, reason: "batch",
    });
    expect(await t.query(api.waitlist.count, {})).toMatchObject({ total: 1, pending: 0, invited: 1 });
  });
});
