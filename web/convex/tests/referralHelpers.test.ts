/**
 * referralHelpers — pure function tests (no Convex runtime needed).
 */
import { describe, it, expect } from 'vitest';
import {
  normalizeCode,
  isValidCodeShape,
  isDenylisted,
  computeCurrentTier,
  tiersToGrant,
  computeRewardAmount,
  idempotencyKey,
  normalizeInfluencerTerms,
  effectiveTerms,
  DEFAULT_CONFIG,
  DEFAULT_VESTING_DAYS,
  MAX_REWARD_CREDITS,
} from '../referralHelpers';

const TIERS = DEFAULT_CONFIG.tiers;

describe('referralHelpers', () => {
  describe('normalizeCode', () => {
    it('lowercases and trims', () => {
      expect(normalizeCode('  MyCode  ')).toBe('mycode');
    });
    it('replaces spaces with dashes', () => {
      expect(normalizeCode('my code here')).toBe('my-code-here');
    });
  });

  describe('isValidCodeShape', () => {
    it('accepts 4-24 char alnum+dash codes', () => {
      expect(isValidCodeShape('abcd')).toBe(true);
      expect(isValidCodeShape('my-code-123')).toBe(true);
      expect(isValidCodeShape('a'.repeat(24))).toBe(true);
    });
    it('rejects too short', () => {
      expect(isValidCodeShape('abc')).toBe(false);
    });
    it('rejects too long', () => {
      expect(isValidCodeShape('a'.repeat(25))).toBe(false);
    });
    it('rejects uppercase', () => {
      expect(isValidCodeShape('ABCD')).toBe(false);
    });
    it('rejects special characters', () => {
      expect(isValidCodeShape('ab!d')).toBe(false);
    });
  });

  describe('isDenylisted', () => {
    it('blocks reserved words', () => {
      expect(isDenylisted('admin')).toBe(true);
      expect(isDenylisted('support')).toBe(true);
      expect(isDenylisted('test')).toBe(true);
    });
    it('allows normal codes', () => {
      expect(isDenylisted('josh-123')).toBe(false);
    });
  });

  describe('computeCurrentTier', () => {
    it('returns null for 0 conversions', () => {
      expect(computeCurrentTier(0, TIERS)).toBeNull();
    });
    it('returns tier 1 for 1 conversion', () => {
      expect(computeCurrentTier(1, TIERS)?.threshold).toBe(1);
    });
    it('returns tier 2 for 5 conversions', () => {
      expect(computeCurrentTier(5, TIERS)?.threshold).toBe(5);
    });
    it('returns highest tier for 5000+ conversions', () => {
      expect(computeCurrentTier(10000, TIERS)?.threshold).toBe(5000);
    });
  });

  describe('tiersToGrant', () => {
    it('grants tier 1 when crossing from 0 to 1', () => {
      const grants = tiersToGrant(1, TIERS, new Set());
      expect(grants).toHaveLength(1);
      expect(grants[0].threshold).toBe(1);
    });
    it('skips already-granted tiers', () => {
      const grants = tiersToGrant(5, TIERS, new Set([1]));
      expect(grants).toHaveLength(1);
      expect(grants[0].threshold).toBe(5);
    });
    it('grants multiple tiers when jumping', () => {
      const grants = tiersToGrant(50, TIERS, new Set());
      expect(grants).toHaveLength(3); // 1, 5, 50
    });
    it('returns empty when all tiers already granted', () => {
      const grants = tiersToGrant(50, TIERS, new Set([1, 5, 50]));
      expect(grants).toHaveLength(0);
    });
  });

  describe('computeRewardAmount', () => {
    it('returns base reward when no multiplier', () => {
      expect(computeRewardAmount(500, 'starter', {})).toBe(500);
    });
    it('applies plan multiplier', () => {
      expect(computeRewardAmount(500, 'pro', { pro: 3 })).toBe(1500);
    });
    it('rounds to integer', () => {
      expect(computeRewardAmount(333, 'builder', { builder: 1.5 })).toBe(500);
    });
  });

  describe('idempotencyKey', () => {
    it('produces consistent keys', () => {
      expect(idempotencyKey('conversion', 'user-1')).toBe('conversion:user-1');
      expect(idempotencyKey('hosting', 'user-2')).toBe('hosting:user-2');
    });
  });

  describe('normalizeInfluencerTerms', () => {
    it('returns undefined for nothing set, so blank stores no override', () => {
      expect(normalizeInfluencerTerms(undefined)).toBeUndefined();
      expect(normalizeInfluencerTerms(null)).toBeUndefined();
      expect(normalizeInfluencerTerms({})).toBeUndefined();
      expect(normalizeInfluencerTerms({ conversionReward: undefined })).toBeUndefined();
    });

    it('keeps only the fields that were actually set', () => {
      expect(normalizeInfluencerTerms({ conversionReward: 2000 })).toEqual({
        conversionReward: 2000,
      });
    });

    it('accepts zero for rewards, caps and vesting', () => {
      expect(
        normalizeInfluencerTerms({
          conversionReward: 0,
          hostingReward: 0,
          dailyRewardCapPerReferrer: 0,
          vestingDays: 0,
        }),
      ).toEqual({
        conversionReward: 0,
        hostingReward: 0,
        dailyRewardCapPerReferrer: 0,
        vestingDays: 0,
      });
    });

    it('rejects a zero-day attribution window', () => {
      expect(() => normalizeInfluencerTerms({ attributionWindowDays: 0 })).toThrow(
        /attributionWindowDays/,
      );
    });

    it('rejects negatives, fractions and out-of-range days', () => {
      expect(() => normalizeInfluencerTerms({ conversionReward: -1 })).toThrow(/between/);
      expect(() => normalizeInfluencerTerms({ hostingReward: 12.5 })).toThrow(/whole number/);
      expect(() => normalizeInfluencerTerms({ vestingDays: 400 })).toThrow(/between/);
      expect(() => normalizeInfluencerTerms({ attributionWindowDays: 366 })).toThrow(/between/);
    });

    it('rejects a credit figure past the typo ceiling', () => {
      expect(() =>
        normalizeInfluencerTerms({ conversionReward: MAX_REWARD_CREDITS + 1 }),
      ).toThrow(/between/);
      expect(normalizeInfluencerTerms({ conversionReward: MAX_REWARD_CREDITS })).toEqual({
        conversionReward: MAX_REWARD_CREDITS,
      });
    });
  });

  describe('effectiveTerms', () => {
    const config = {
      conversionReward: 500,
      hostingReward: 1000,
      attributionWindowDays: 30,
      dailyRewardCapPerReferrer: 50_000,
    };

    it('falls back to the global config when there is no override', () => {
      expect(effectiveTerms(config, undefined)).toEqual({
        ...config,
        vestingDays: DEFAULT_VESTING_DAYS,
      });
    });

    it('overrides only the fields the deal names', () => {
      const terms = effectiveTerms(config, { conversionReward: 2500, vestingDays: 7 });
      expect(terms.conversionReward).toBe(2500);
      expect(terms.vestingDays).toBe(7);
      expect(terms.hostingReward).toBe(1000);
      expect(terms.attributionWindowDays).toBe(30);
    });

    it('honors a zero override rather than treating it as unset', () => {
      expect(effectiveTerms(config, { hostingReward: 0, vestingDays: 0 })).toMatchObject({
        hostingReward: 0,
        vestingDays: 0,
      });
    });

    it('falls back to program defaults when the config row is missing', () => {
      expect(effectiveTerms(null, null)).toEqual({
        conversionReward: DEFAULT_CONFIG.conversionReward,
        hostingReward: DEFAULT_CONFIG.hostingReward,
        attributionWindowDays: DEFAULT_CONFIG.attributionWindowDays,
        dailyRewardCapPerReferrer: DEFAULT_CONFIG.dailyRewardCapPerReferrer,
        vestingDays: DEFAULT_VESTING_DAYS,
      });
    });
  });
});
