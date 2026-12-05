import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const DEV_BYPASS = "dev-bypass";

describe("admin.devBypass.ensureOperator", () => {
  it("creates the dev operator with a founder role", async () => {
    const t = testAnon();
    const first = await t.mutation(internal.admin.devBypass.ensureOperator, {});
    expect(first.created).toBe(true);

    const me = await t
      .withIdentity({ subject: DEV_BYPASS })
      .query(api.admin.auth.me, {});
    expect(me.role).toBe("founder");
  });

  it("is idempotent and re-promotes a demoted row", async () => {
    const t = testAnon();
    const { userId } = await t.mutation(internal.admin.devBypass.ensureOperator, {});

    const second = await t.mutation(internal.admin.devBypass.ensureOperator, {});
    expect(second).toMatchObject({ userId, created: false, promoted: false });

    await t.run(async (ctx) => {
      await ctx.db.patch(userId, { role: undefined });
    });
    const third = await t.mutation(internal.admin.devBypass.ensureOperator, {});
    expect(third).toMatchObject({ userId, created: false, promoted: true });
  });

  it("grants nothing to callers who are not the dev operator", async () => {
    const t = testAnon();
    await t.mutation(internal.admin.devBypass.ensureOperator, {});

    await expect(
      t.query(api.admin.plans.list as any, { callerExternalId: DEV_BYPASS }),
    ).rejects.toThrow(/Unauthenticated|forbidden/);
  });
});
