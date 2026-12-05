/**
 * Returns the verified caller identity from the Convex auth JWT bridge.
 *
 * Public + safe: a caller can only ever see their OWN identity (the `sub` of
 * their token), never anyone else's. Returns `{ externalId: null }` when the
 * request carries no token. Used to confirm the bridge is wired and for
 * client-side "am I authenticated to Convex" checks.
 */
import { query } from "./_generated/server";
import { callerExternalId } from "./authHelpers";

export const whoami = query({
  args: {},
  handler: async (ctx) => {
    return { externalId: await callerExternalId(ctx) };
  },
});
