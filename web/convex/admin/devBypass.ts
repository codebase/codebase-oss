/**
 * Local dev bypass — operator account provisioning.
 *
 * The dev bypass (NEXT_PUBLIC_DEV_SETTINGS_BYPASS) authenticates the browser as
 * a synthetic externalId. Since B0 every admin function derives the caller from
 * the verified token, so the bypass only opens the /admin surface if a users row
 * with that externalId actually holds an admin role — this mutation creates it.
 *
 * Two things keep this from being a production hole:
 *   1. internalMutation — reachable only with the Convex admin key, never from a
 *      browser. Anything holding that key can already patch the table directly.
 *   2. The externalId is hardcoded, and only /api/convex-token mints tokens for
 *      it — under `NODE_ENV === 'development'`. Even if the row existed on a
 *      production deployment, nothing would ever authenticate as it.
 */
import { v } from "convex/values";
import { internalMutation } from "../_generated/server";

/** Must stay in sync with DEV_BYPASS_EXTERNAL_ID in web/lib/devSettingsBypass.ts. */
const DEV_BYPASS_EXTERNAL_ID = "dev-bypass";
const DEV_BYPASS_ROLE = "founder";

/**
 * Idempotently ensure the dev-bypass operator exists with a founder role.
 * Returns the row id plus whether anything was written, so the caller can log
 * the first-run provisioning without re-reading.
 */
export const ensureOperator = internalMutation({
  args: {},
  returns: v.object({
    userId: v.id("users"),
    created: v.boolean(),
    promoted: v.boolean(),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", DEV_BYPASS_EXTERNAL_ID))
      .unique();

    if (existing) {
      if (existing.role === DEV_BYPASS_ROLE) {
        return { userId: existing._id, created: false, promoted: false };
      }
      await ctx.db.patch(existing._id, { role: DEV_BYPASS_ROLE, updatedAt: now });
      return { userId: existing._id, created: false, promoted: true };
    }

    const userId = await ctx.db.insert("users", {
      externalId: DEV_BYPASS_EXTERNAL_ID,
      name: "Dev Bypass",
      email: "dev-bypass@localhost",
      role: DEV_BYPASS_ROLE,
      createdAt: now,
      updatedAt: now,
    });
    return { userId, created: true, promoted: true };
  },
});
