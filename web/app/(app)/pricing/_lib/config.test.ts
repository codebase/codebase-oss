import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  DEFAULT_TEAMS_TIER,
  DEFAULT_TIERS,
  approxBuilds,
  convexPlanToTier,
  resolveConfig,
  resolveCurrentPlanId,
  resolvePricingTierAction,
  resolveFaq,
  resolveTiers,
} from './config';

describe('resolveCurrentPlanId', () => {
  it('prefers the billing plan id', () => {
    expect(resolveCurrentPlanId({ planId: 'pro', planName: 'Free' })).toBe('pro');
  });

  it('maps display names to public tier ids', () => {
    expect(resolveCurrentPlanId({ planName: 'Indie' })).toBe('starter');
    expect(resolveCurrentPlanId({ planName: 'Team' })).toBe('teams');
  });

  it('returns null without trustworthy billing data', () => {
    expect(resolveCurrentPlanId(undefined)).toBeNull();
    expect(resolveCurrentPlanId({ planId: 123 })).toBeNull();
  });
});

describe('resolvePricingTierAction', () => {
  it('sends the current paid tier to plan management instead of checkout', () => {
    expect(resolvePricingTierAction({
      tierId: 'pro',
      currentPlanId: 'pro',
      billingCycle: 'monthly',
      defaultLabel: 'Go Pro',
    })).toEqual({ href: '/settings/billing', label: 'Manage plan', isCurrent: true });
  });

  it('keeps acquisition paths for other paid tiers', () => {
    expect(resolvePricingTierAction({
      tierId: 'builder',
      currentPlanId: 'pro',
      billingCycle: 'annual',
      defaultLabel: 'Choose Builder',
    })).toEqual({
      href: '/checkout?plan=builder&cycle=annual',
      label: 'Choose Builder',
      isCurrent: false,
    });
  });

  it('keeps the free tier pointed at the workspace', () => {
    expect(resolvePricingTierAction({
      tierId: 'free',
      currentPlanId: 'free',
      billingCycle: 'monthly',
      defaultLabel: 'Start Building',
    })).toEqual({ href: '/workspace', label: 'Start Building', isCurrent: true });
  });
});

describe('approxBuilds', () => {
  it('divides by the measured credits per build, rounded down', () => {
    expect(approxBuilds(1000, 15)).toBe(66);
    expect(approxBuilds(200, 15)).toBe(13);
    expect(approxBuilds(125000, 15)).toBe(8333);
    expect(approxBuilds(-5, 15)).toBe(0);
    expect(approxBuilds(1000, 0)).toBe(0);
  });

  it('keeps the retail-card budget for callers that have no measurement', () => {
    expect(approxBuilds(1000)).toBe(7);
    expect(approxBuilds(25000)).toBe(178);
  });
});

describe('fallback tiers', () => {
  it('state only credits: Free is 1,000 credits, no turn pools or hand-typed build counts anywhere', () => {
    const free = DEFAULT_TIERS.find((t) => t.id === 'free')!;
    expect(free.credits).toBe(1000);
    expect(free.features[0]?.label).toBe('1,000 credits a month');
    for (const tier of [...DEFAULT_TIERS, DEFAULT_TEAMS_TIER]) {
      expect(tier).not.toHaveProperty('turns');
      expect(tier.projects).not.toHaveProperty('cooldownMinutes');
      expect(tier.features.map((f) => f.label).join(' ')).not.toMatch(/turns?\b|successful builds|metered|about [\d,]+ builds/i);
      expect(tier.features.some((f) => f.label === `${tier.credits.toLocaleString('en-US')} ${tier.id === 'teams' ? 'shared ' : ''}credits a month`)).toBe(true);
    }
  });
});

describe('convexPlanToTier', () => {
  it('maps cents to dollars and reads the monthly credit grant', () => {
    const tier = convexPlanToTier({
      planId: 'pro',
      name: 'Pro',
      priceMonthlyFounderCents: 6500,
      priceMonthlyFullCents: 13200,
      priceAnnualFounderCents: 4900,
      priceAnnualFullCents: 9900,
      monthlyCredits: 25000,
      activeProjectCap: -1,
      cta: 'Go Pro',
      highlighted: false,
      features: [{ label: '25,000 credits a month' }],
    });
    expect(tier.id).toBe('pro');
    expect(tier.pricing.monthly).toEqual({ founder: 65, full: 132 });
    expect(tier.pricing.annual).toEqual({ founder: 49, full: 99 });
    expect(tier.credits).toBe(25000);
    expect(tier.projects).toEqual({ active: -1 });
    expect(tier.cta).toBe('Go Pro');
    expect(tier).not.toHaveProperty('turns');
  });

  it('drops legacy turn-pool bullets and rewrites legacy credit bullets', () => {
    const tier = convexPlanToTier({
      planId: 'starter',
      name: 'Indie',
      monthlyCredits: 2000,
      features: [
        { label: '30 successful builds/mo — any model' },
        { label: '2,000 metered credits for model usage' },
        { label: 'All models available' },
      ],
    });
    expect(tier.features.map((f) => f.label)).toEqual([
      '2,000 credits a month',
      'All models available',
    ]);
  });

  it('leaves `full` undefined when Convex did not set full price', () => {
    const tier = convexPlanToTier({
      planId: 'free',
      name: 'Free',
      priceMonthlyFounderCents: 0,
      priceAnnualFounderCents: 0,
      monthlyCredits: 1000,
    });
    expect(tier.pricing.monthly.full).toBeUndefined();
    expect(tier.pricing.annual.full).toBeUndefined();
  });

  it('coerces BigInt fields from legacy rows without throwing', () => {
    const tier = convexPlanToTier({
      planId: 'starter',
      name: 'Starter',
      priceMonthlyFounderCents: BigInt(1600) as unknown as number,
      priceAnnualFounderCents: BigInt(1200) as unknown as number,
      monthlyCredits: BigInt(2000) as unknown as number,
      activeProjectCap: BigInt(5) as unknown as number,
      slotCap: BigInt(1337) as unknown as number,
      slotsFilled: BigInt(0) as unknown as number,
    });
    expect(tier.pricing.monthly.founder).toBe(16);
    expect(tier.pricing.annual.founder).toBe(12);
    expect(tier.credits).toBe(2000);
    expect(tier.projects.active).toBe(5);
    expect(tier.slotCap).toBe(1337);
    expect(tier.slotsFilled).toBe(0);
  });
});

describe('resolveTiers', () => {
  const fallbackTeam = {
    pricing: {
      annual: { founder: 149, full: 299 },
      monthly: { founder: 199, full: 399 },
    },
    slotCap: 337,
    slotsFilled: 0,
  };
  const fallbackTiers = [
    { id: 'free', name: 'Free', pricing: { annual: { founder: 0 }, monthly: { founder: 0 } }, credits: 1000, projects: { active: 1 }, cta: 'Start', features: [] },
  ] as any;

  it('falls back to defaults when rows is undefined', () => {
    const r = resolveTiers(undefined, fallbackTiers, fallbackTeam);
    expect(r.tiers).toBe(fallbackTiers);
    expect(r.teamsSlotCap).toBe(337);
  });

  it('falls back to defaults when rows is empty', () => {
    const r = resolveTiers([], fallbackTiers, fallbackTeam);
    expect(r.tiers).toBe(fallbackTiers);
  });

  it('separates the team row and sorts non-team tiers by sortOrder', () => {
    const rows = [
      {
        planId: 'teams',
        name: 'Teams',
        isTeam: true,
        sortOrder: 50,
        priceMonthlyFounderCents: 19900,
        priceMonthlyFullCents: 39900,
        priceAnnualFounderCents: 14900,
        priceAnnualFullCents: 29900,
        slotCap: 100,
        slotsFilled: 10,
        features: [],
      },
      { planId: 'pro', name: 'Pro', sortOrder: 40, features: [], priceMonthlyFounderCents: 0, priceAnnualFounderCents: 0 },
      { planId: 'free', name: 'Free', sortOrder: 10, features: [], priceMonthlyFounderCents: 0, priceAnnualFounderCents: 0 },
    ];
    const r = resolveTiers(rows, fallbackTiers, fallbackTeam);
    expect(r.tiers.map((t) => t.id)).toEqual(['free', 'pro']);
    expect(r.teamsSlotCap).toBe(100);
    expect(r.teamsSlotsFilled).toBe(10);
    expect(r.teamsPricing.monthly.founder).toBe(199);
  });

  it('excludes rows flagged isVisible:false', () => {
    const rows = [
      { planId: 'free', name: 'Free', isVisible: true, sortOrder: 10, features: [], priceMonthlyFounderCents: 0, priceAnnualFounderCents: 0 },
      { planId: 'hidden', name: 'Hidden', isVisible: false, sortOrder: 20, features: [], priceMonthlyFounderCents: 0, priceAnnualFounderCents: 0 },
    ];
    const r = resolveTiers(rows, fallbackTiers, fallbackTeam);
    expect(r.tiers.map((t) => t.id)).toEqual(['free']);
  });
});

describe('resolveConfig', () => {
  it('returns DEFAULT_CONFIG when row is undefined', () => {
    expect(resolveConfig(undefined)).toEqual(DEFAULT_CONFIG);
  });

  it('overlays provided fields over defaults', () => {
    const merged = resolveConfig({ promoCode: 'spring', annualBonusPct: 30 });
    expect(merged.promoCode).toBe('spring');
    expect(merged.annualBonusPct).toBe(30);
    expect(merged.heroTitle).toBe(DEFAULT_CONFIG.heroTitle);
  });

  it('coerces BigInt annualBonusPct from legacy rows', () => {
    const merged = resolveConfig({
      annualBonusPct: BigInt(25) as unknown as number,
    });
    expect(merged.annualBonusPct).toBe(25);
    expect(typeof merged.annualBonusPct).toBe('number');
  });

  it('does not let stale founder scarcity copy override launch-safe defaults', () => {
    const merged = resolveConfig({
      founderBannerTitle: 'Founder promo',
      founderBannerCopy:
        'Early adopters get 40-50% off every paid plan, locked in for the lifetime of your subscription.',
    });
    expect(merged.founderBannerTitle).toBe('Beta pricing');
    expect(merged.founderBannerCopy).toContain('No promo code or annual commitment required.');
  });

  it('normalizes the retired turn- and build-allowance annual messages to credits', () => {
    for (const legacy of [
      'Save 25% + 20% more turns & credits with annual',
      'Save about 25% + get 20% more successful builds & credits with annual',
    ]) {
      expect(resolveConfig({ annualDiscountCopy: legacy }).annualDiscountCopy)
        .toBe('Save about 25% + get 20% more credits with annual');
    }
  });
});

describe('resolveFaq', () => {
  const fallback = [
    { q: 'Fallback Q', a: 'Fallback A' },
    { q: 'Fallback Q2', a: 'Fallback A2' },
  ];

  it('returns fallback when rows is undefined', () => {
    expect(resolveFaq(undefined, fallback)).toBe(fallback);
  });

  it('returns fallback when rows is empty', () => {
    expect(resolveFaq([], fallback)).toBe(fallback);
  });

  it('maps Convex rows onto the renderable shape', () => {
    const rows = [
      { question: 'Q1', answer: 'A1' },
      { question: 'Q2', answer: 'A2' },
    ];
    expect(resolveFaq(rows, fallback)).toEqual([
      { q: 'Q1', a: 'A1' },
      { q: 'Q2', a: 'A2' },
    ]);
  });
});
