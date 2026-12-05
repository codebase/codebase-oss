import type { Tone } from './AdminOps';

export type ReferralConfig = {
  seeded: boolean;
  conversionReward: number;
  hostingReward: number;
  attributionWindowDays: number;
  dailyRewardCapPerReferrer: number;
  tiers: Array<{ threshold: number; bonusCredits: number; label: string }>;
  planMultipliers: Record<string, number>;
};

/**
 * Credits the program would mint per month at the observed funnel volume.
 * Deliberately ignores tier bonuses — those are lumpy one-offs, and folding
 * them into a per-month figure would make the number look smooth when it
 * isn't. Tier liability is shown separately.
 */
export function projectedMonthlyCredits(
  conversionsPerMonth: number,
  hostingsPerMonth: number,
  conversionReward: number,
  hostingReward: number,
): number {
  const safe = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
  return (
    safe(conversionsPerMonth) * safe(conversionReward) +
    safe(hostingsPerMonth) * safe(hostingReward)
  );
}

/**
 * How alarming is a reward-rate change? Raising what we mint is the dangerous
 * direction; lowering it is a churn risk, not a solvency risk, so it warns at
 * a looser threshold.
 */
export function rewardChangeTone(before: number, after: number): Tone {
  if (before <= 0) return after > 0 ? 'warning' : 'neutral';
  const delta = (after - before) / before;
  if (delta >= 0.5) return 'danger';
  if (delta > 0) return 'warning';
  if (delta <= -0.5) return 'warning';
  return 'neutral';
}

/** True when a change needs typed confirmation before it can be applied. */
export function requiresTypedConfirm(before: number, after: number): boolean {
  return before > 0 && (after - before) / before >= 0.5;
}

export function fmtRate(rate: number | null): string {
  if (rate === null) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

export function fmtCredits(credits: number): string {
  return credits.toLocaleString();
}

/** Human label for the flag enum the hourly sweep writes. */
export const FLAG_LABEL: Record<string, string> = {
  'self-referral': 'Self-referral',
  'anon-cluster-velocity': 'Anon cluster velocity',
  'reward-velocity': 'Reward velocity',
  'email-domain-match': 'Email domain match',
  'rapid-upgrade-downgrade': 'Rapid upgrade/downgrade',
};
