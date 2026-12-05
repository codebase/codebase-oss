import { internalMutation } from "../_generated/server";

// Idempotent seed of the codebase-cli OAuth client row. Run once via
// the Convex dashboard (Functions → seed/codebaseCliClient → seed →
// Run). Re-running is safe; returns {status: "exists"} the second time.
//
// redirect_uri validation in oauth.js is a startsWith() prefix match,
// so listing "http://127.0.0.1" accepts every dynamic port the CLI's
// localhost callback server picks. localhost is also accepted in case
// 127.0.0.1 resolution disagrees on the user's machine.
const TARGET = {
  name: "Codebase CLI",
  redirectUris: ["http://127.0.0.1", "http://localhost"],
  scopes: ["inference", "projects", "credits", "builds:read", "builds:write"],
} as const;

export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", "codebase-cli"))
      .unique();
    if (existing) {
      const sameUris =
        existing.redirectUris.length === TARGET.redirectUris.length &&
        existing.redirectUris.every((u, i) => u === TARGET.redirectUris[i]);
      const sameScopes =
        existing.scopes.length === TARGET.scopes.length &&
        existing.scopes.every((s, i) => s === TARGET.scopes[i]);
      if (sameUris && sameScopes && existing.name === TARGET.name) {
        return { status: "exists", id: existing._id };
      }
      await ctx.db.patch(existing._id, {
        name: TARGET.name,
        redirectUris: [...TARGET.redirectUris],
        scopes: [...TARGET.scopes],
      });
      return { status: "updated", id: existing._id };
    }
    const id = await ctx.db.insert("oauthClients", {
      clientId: "codebase-cli",
      name: TARGET.name,
      redirectUris: [...TARGET.redirectUris],
      scopes: [...TARGET.scopes],
      createdAt: Date.now(),
    });
    return { status: "created", id };
  },
});
