/**
 * Which identity, if any, the settings form should seed from this payload.
 *
 * `accountSettings.get` answers a still-authenticating (anonymous) Convex
 * client with an empty-defaults payload whose `user.externalId` is blank.
 * Seeding from that and auto-saving would write defaults over the user's real
 * preferences, and re-seeding on every payload change (a credit balance tick)
 * would wipe edits in progress. So: seed only from a payload that names a
 * user, and only once per user.
 */
export function settingsSeedIdentity(
  payload: { user: { externalId: string } } | null | undefined,
  seededFor: string | null,
): string | null {
  const identity = payload?.user.externalId?.trim();
  if (!identity) return null;
  return identity === seededFor ? null : identity;
}

/** QA tester id from the middleware's `codebase-qa-user` cookie or a `?token=`. */
export function readQaUserId(cookie: string, urlToken: string | null): string | null {
  const match = cookie.match(/(?:^|;\s*)codebase-qa-user=([^;]+)/);
  if (match) {
    try {
      return decodeURIComponent(match[1]!);
    } catch {
      return null;
    }
  }
  if (!urlToken) return null;
  const parts = urlToken.split('-');
  return parts.length >= 2 ? parts[parts.length - 1]!.toLowerCase() : null;
}
