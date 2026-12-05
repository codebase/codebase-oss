import type { Tone } from './AdminOps';

/**
 * Collapse a key's lifecycle fields into one operator-facing state.
 * Order matters: revoked beats expired beats stale. A revoked key that also
 * expired is still "revoked" — that is the fact an incident review needs.
 */
export function keyState(
  key: { revokedAt: number | null; expiresAt: number | null; lastUsedAt: number | null; createdAt: number },
  now = Date.now(),
): { label: string; tone: Tone } {
  if (key.revokedAt) return { label: 'revoked', tone: 'neutral' };
  if (key.expiresAt && key.expiresAt <= now) return { label: 'expired', tone: 'neutral' };
  const lastUse = key.lastUsedAt ?? key.createdAt;
  if (now - lastUse > 90 * 24 * 60 * 60 * 1000) return { label: 'stale', tone: 'warning' };
  return { label: 'active', tone: 'positive' };
}

/** A share link with no expiry is a permanent grant handed out in a URL. */
export function shareTokenState(
  token: { revokedAt: number | null; expiresAt: number | null; role: string },
  now = Date.now(),
): { label: string; tone: Tone } {
  if (token.revokedAt) return { label: 'revoked', tone: 'neutral' };
  if (token.expiresAt && token.expiresAt <= now) return { label: 'expired', tone: 'neutral' };
  if (!token.expiresAt) return { label: 'no expiry', tone: 'warning' };
  return { label: 'active', tone: 'positive' };
}
