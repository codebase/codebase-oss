/**
 * Pure helpers for the referral/affiliate system.
 * No Convex context dependency — testable in isolation.
 */

const CODE_PATTERN = /^[a-z0-9-]{4,24}$/;

const DENYLIST = new Set([
  "admin", "codebase", "team", "support", "help", "staff", "mod",
  "moderator", "official", "root", "system", "null", "undefined",
  "test", "demo", "affiliate", "referral", "ref", "invite",
]);

export interface TierDef {
  threshold: number;
  bonusCredits: number;
  label: string;
}

/** Program-wide vesting period. Per-influencer terms can override it. */
export const DEFAULT_VESTING_DAYS = 30;

/**
 * Absurdity ceiling on any credit figure an operator can type, global or
 * per-influencer. A fat-fingered extra zero mints credits silently until
 * the ledger says otherwise, and the global row is no safer than a deal
 * row — it is simply wrong for everyone at once. A typo guard, not a
 * policy limit: a real change above this is a deploy, reviewed by someone.
 */
export const MAX_REWARD_CREDITS = 10_000_000;

/**
 * Per-influencer overrides of the referral economics. Each field is
 * independently optional — absent means "inherit the global config".
 */
export interface InfluencerTerms {
  conversionReward?: number;
  hostingReward?: number;
  attributionWindowDays?: number;
  dailyRewardCapPerReferrer?: number;
  vestingDays?: number;
}

interface Bound {
  min: number;
  max: number;
}

const TERM_BOUNDS: Record<keyof InfluencerTerms, Bound> = {
  conversionReward: { min: 0, max: MAX_REWARD_CREDITS },
  hostingReward: { min: 0, max: MAX_REWARD_CREDITS },
  dailyRewardCapPerReferrer: { min: 0, max: MAX_REWARD_CREDITS },
  // A zero-day attribution window would silently attribute nothing, which
  // reads as a broken integration rather than a term. One day is the floor.
  attributionWindowDays: { min: 1, max: 365 },
  // Zero vesting is legitimate — a trusted partner paid on the spot.
  vestingDays: { min: 0, max: 365 },
};

/**
 * Validate an operator-supplied term set and drop the empty fields.
 *
 * Returns `undefined` when nothing was set, so an all-blank advanced form
 * stores no override at all. Storing `{}` would be indistinguishable from a
 * real deal in every read, and every future default change would have to ask
 * whether the empty object meant "inherit" or "was deliberately set".
 */
export function normalizeInfluencerTerms(
  raw: InfluencerTerms | null | undefined,
): InfluencerTerms | undefined {
  if (!raw) return undefined;
  const out: InfluencerTerms = {};
  for (const key of Object.keys(TERM_BOUNDS) as Array<keyof InfluencerTerms>) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    const bound = TERM_BOUNDS[key];
    if (!Number.isInteger(value)) {
      throw new Error(`referrals: ${key} must be a whole number`);
    }
    if (value < bound.min || value > bound.max) {
      throw new Error(`referrals: ${key} must be between ${bound.min} and ${bound.max}`);
    }
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface EffectiveTerms {
  conversionReward: number;
  hostingReward: number;
  attributionWindowDays: number;
  dailyRewardCapPerReferrer: number;
  vestingDays: number;
}

/**
 * Collapse the global config and one referrer's overrides into the numbers
 * the reward engine actually spends. Resolving in one place is what keeps a
 * stored override from being honored on conversions but ignored on vesting.
 */
export function effectiveTerms(
  config: Partial<EffectiveTerms> | null | undefined,
  override: InfluencerTerms | null | undefined,
): EffectiveTerms {
  const o = override ?? {};
  const c = config ?? {};
  return {
    conversionReward: o.conversionReward ?? c.conversionReward ?? DEFAULT_CONFIG.conversionReward,
    hostingReward: o.hostingReward ?? c.hostingReward ?? DEFAULT_CONFIG.hostingReward,
    attributionWindowDays:
      o.attributionWindowDays ?? c.attributionWindowDays ?? DEFAULT_CONFIG.attributionWindowDays,
    dailyRewardCapPerReferrer:
      o.dailyRewardCapPerReferrer ??
      c.dailyRewardCapPerReferrer ??
      DEFAULT_CONFIG.dailyRewardCapPerReferrer,
    vestingDays: o.vestingDays ?? DEFAULT_VESTING_DAYS,
  };
}

export const DEFAULT_CONFIG = {
  conversionReward: 500,
  hostingReward: 1000,
  planMultipliers: {} as Record<string, number>,
  tiers: [
    { threshold: 1, bonusCredits: 100, label: "Referrer" },
    { threshold: 5, bonusCredits: 500, label: "Connector" },
    { threshold: 50, bonusCredits: 10_000, label: "Super Referrer" },
    { threshold: 500, bonusCredits: 150_000, label: "Community Builder" },
    { threshold: 5000, bonusCredits: 2_000_000, label: "Founding Partner" },
  ] satisfies TierDef[],
  attributionWindowDays: 30,
  dailyRewardCapPerReferrer: 50_000,
};

export function normalizeCode(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, "-");
}

export function isValidCodeShape(code: string): boolean {
  return CODE_PATTERN.test(code);
}

export function isDenylisted(code: string): boolean {
  return DENYLIST.has(code);
}

/**
 * Generate a system referral code in the format `name-12345`.
 * Uses a 5-digit numeric suffix derived from the user identity so
 * every auto-generated code is globally unique and recognizable.
 * Vanity codes (name-only, no numeric suffix) are admin-issued only.
 */
export function generateSystemCode(userId: string): string {
  const hash = simpleHash(userId + Date.now().toString(36));
  // Take first 4 alpha chars from hash as the name portion
  const name = hash.replace(/[^a-z]/g, '').slice(0, 4) || 'user';
  // 5-digit numeric suffix from hash
  const digits = String(Math.abs(simpleHashNum(userId + Date.now().toString())) % 100000).padStart(5, '0');
  return `${name}-${digits}`;
}

/** Returns true if the code has the standard name-digits format */
export function isSystemCodeFormat(code: string): boolean {
  return /^[a-z]+-\d+$/.test(code);
}

/** Returns true if the code is a vanity code (no numeric suffix) */
export function isVanityCode(code: string): boolean {
  return isValidCodeShape(code) && !isSystemCodeFormat(code);
}

function simpleHashNum(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return h;
}

export function idempotencyKey(eventType: string, userId: string): string {
  return `${eventType}:${userId}`;
}

export function computeCurrentTier(
  distinctConversions: number,
  tiers: TierDef[],
): TierDef | null {
  let current: TierDef | null = null;
  for (const t of tiers) {
    if (distinctConversions >= t.threshold) current = t;
    else break;
  }
  return current;
}

export function tiersToGrant(
  distinctConversions: number,
  tiers: TierDef[],
  alreadyGrantedThresholds: Set<number>,
): TierDef[] {
  return tiers.filter(
    (t) => distinctConversions >= t.threshold && !alreadyGrantedThresholds.has(t.threshold),
  );
}

export function computeRewardAmount(
  baseReward: number,
  planId: string,
  planMultipliers: Record<string, number>,
): number {
  const multiplier = planMultipliers[planId] ?? 1;
  return Math.round(baseReward * multiplier);
}

function simpleHash(input: string): string {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = ((h << 5) - h + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(36).slice(0, 8);
}
