import type { Tone } from './AdminOps';

export const STALE_ROTATION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Credential hygiene as one badge. Expiry beats rotation age: an expired
 * credential is already broken, a stale one is only a policy problem.
 */
export function credentialTone(
  credential: { expiresAt: number | null; lastRotatedAt: number },
  now = Date.now(),
): { label: string; tone: Tone } {
  if (credential.expiresAt && credential.expiresAt <= now) {
    return { label: 'expired', tone: 'danger' };
  }
  if (credential.expiresAt && credential.expiresAt - now < 30 * DAY_MS) {
    return { label: 'expiring', tone: 'warning' };
  }
  const rotatedDaysAgo = Math.floor((now - credential.lastRotatedAt) / DAY_MS);
  if (rotatedDaysAgo > STALE_ROTATION_DAYS) {
    return { label: `${rotatedDaysAgo}d since rotation`, tone: 'warning' };
  }
  return { label: 'ok', tone: 'positive' };
}

export function auditActionTone(action: string): Tone {
  if (action === 'revoked' || action === 'deleted') return 'danger';
  if (action === 'rotated' || action === 'scope_changed') return 'warning';
  if (action === 'accessed') return 'info';
  return 'neutral';
}

/** Production-scoped secrets are the ones whose exposure reaches real users. */
export function projectSecretTone(production: number): Tone {
  return production > 0 ? 'warning' : 'neutral';
}
