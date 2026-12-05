import type { Tone } from './AdminOps';

/**
 * Publish-time trust signals collapse to one operator-facing risk read.
 * A failed SAST scan outranks the badge: the badge is advisory metadata,
 * the scan is a result.
 */
export function riskLabel(securityBadge: string, sastClean: boolean | null): string {
  if (sastClean === false) return 'SAST fail';
  if (securityBadge === 'warnings') return 'warnings';
  if (securityBadge === 'verified') return 'verified';
  return 'unscanned';
}

export function badgeTone(securityBadge: string, sastClean: boolean | null): Tone {
  if (sastClean === false) return 'danger';
  if (securityBadge === 'warnings') return 'warning';
  if (securityBadge === 'verified') return 'positive';
  return 'neutral';
}
