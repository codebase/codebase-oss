// Shared types + Convex-to-render mapping for the public /pricing page.
// The page mounts with hardcoded defaults and, when Convex is reachable
// and the pricingConfig / plans / pricingFaq tables have data, overlays
// them. Missing rows fall back to the in-file defaults so the page is
// always renderable even on a fresh DB.

export type TierFeature = { label: string; wip?: string };
export type BillingCycle = 'annual' | 'monthly';

export type TierPricing = {
  annual: { founder: number; full?: number };
  monthly: { founder: number; full?: number };
};

export type ProjectQuota = {
  active: number; // -1 = unlimited
};

// One currency (audit §4): a plan is a price and a monthly credit grant.
// 1 credit = $0.001 retail. This is the retail-card cost of a 200k-in /
// 20k-out build on Codebase Auto, a budget rather than a measurement; the
// public /pricing and /models pages state build counts from the measured
// median instead (lib/modelUsage.ts), and the remaining callers in checkout,
// settings and the credit chip still use this budget.
export const CREDITS_PER_AUTO_BUILD = 140;

/** Whole Auto builds a credit balance covers at `perBuild` credits each, rounded down. */
export function approxBuilds(credits: number, perBuild: number = CREDITS_PER_AUTO_BUILD): number {
  if (!(perBuild > 0)) return 0;
  return Math.max(0, Math.floor(credits / perBuild));
}

/** "2,000 credits a month" — the canonical plan bullet; the measured build count is appended at render. */
export function creditsFeatureLabel(credits: number, shared = false): string {
  return `${credits.toLocaleString('en-US')} ${shared ? 'shared ' : ''}credits a month`;
}

export type TierRenderable = {
  id: string;
  name: string;
  pricing: TierPricing;
  credits: number; // monthly grant, before any annual bonus
  projects: ProjectQuota;
  slotCap?: number;
  slotsFilled?: number;
  cta: string;
  highlighted?: boolean;
  features: TierFeature[];
  note?: string;
};

export type PricingConfigResolved = {
  promoCode: string;
  annualBonusPct: number;
  monthlySavingsLabel: string;
  annualDiscountCopy: string;
  founderBannerTitle: string;
  founderBannerCopy: string;
  heroEyebrow: string;
  heroTitle: string;
  heroSubtitle: string;
};

export type FaqRenderable = { q: string; a: string; link?: { href: string; label: string } };

export function resolveCurrentPlanId(
  billing: { planId?: unknown; planName?: unknown } | null | undefined,
): string | null {
  const raw = billing?.planId ?? billing?.planName;
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!normalized) return null;
  if (normalized === 'indie') return 'starter';
  if (normalized === 'team') return 'teams';
  return normalized;
}

export function resolvePricingTierAction({
  tierId,
  currentPlanId,
  billingCycle,
  defaultLabel,
}: {
  tierId: string;
  currentPlanId: string | null;
  billingCycle: BillingCycle;
  defaultLabel: string;
}): { href: string; label: string; isCurrent: boolean } {
  const isCurrent = tierId === currentPlanId;
  if (isCurrent && tierId !== 'free') {
    return { href: '/settings/billing', label: 'Manage plan', isCurrent };
  }
  if (tierId === 'free') {
    return { href: '/workspace', label: defaultLabel, isCurrent };
  }
  return {
    href: `/checkout?plan=${tierId}&cycle=${billingCycle}`,
    label: defaultLabel,
    isCurrent,
  };
}

// Plan rows seeded before the one-currency change still carry turn-pool
// bullets. Pool bullets are dropped (null); credit bullets are rewritten to
// the canonical credits + builds label so the card never promises a pool.
const LEGACY_FEATURE_COPY: Record<string, string | null> = {
  '5 turns + 50 credits, any model': null,
  '30 turns/mo — any model': null,
  '100 turns/mo — any model': null,
  'Unlimited open-weight turns': null,
  '5 successful builds + 50 metered credits': null,
  '30 successful builds/mo — any model': null,
  '100 successful builds/mo — any model': null,
  'Unlimited successful builds': null,
  'Finish your first build on us': null,
  '1,000 credits a month — about 7 builds — plus 5 any-model and 15 fast turns': creditsFeatureLabel(1000),
  '2,000 bonus credits after that': creditsFeatureLabel(2000),
  '2,000 metered credits for model usage': creditsFeatureLabel(2000),
  '8,000 bonus credits after that': creditsFeatureLabel(8000),
  '8,000 metered credits for model usage': creditsFeatureLabel(8000),
  '25,000 credits for corporate models': creditsFeatureLabel(25000),
  '25,000 metered credits for model usage': creditsFeatureLabel(25000),
};

const LEGACY_FOUNDER_TITLE = 'Founder promo';
const LEGACY_FOUNDER_COPY =
  'Early adopters get 40-50% off every paid plan, locked in for the lifetime of your subscription.';
const LEGACY_ANNUAL_COPY = new Set([
  'Save 25% + 20% more turns & credits with annual',
  'Save about 25% + get 20% more successful builds & credits with annual',
]);

// ─── Defaults (kept in sync with Convex seedPricingDefaults) ──────────
export const DEFAULT_CONFIG: PricingConfigResolved = {
  promoCode: 'based',
  annualBonusPct: 20,
  monthlySavingsLabel: 'Save 25%',
  annualDiscountCopy: 'Save about 25% + get 20% more credits with annual',
  founderBannerTitle: 'Beta pricing',
  founderBannerCopy:
    'Introductory pricing is applied automatically at checkout. No promo code or annual commitment required.',
  heroEyebrow: 'Pricing',
  heroTitle: 'Pick a tier. Build the thing.',
  heroSubtitle: 'Honest, usage-based. Cancel anytime.',
};

// Hardcoded fallback tiers used when the Convex plans table is empty or
// still loading. Kept in sync with web/convex/plans.ts :: seed so /pricing
// and /checkout both render without depending on DB state.
export const DEFAULT_TIERS: TierRenderable[] = [
  {
    id: 'free',
    name: 'Free',
    pricing: { annual: { founder: 0 }, monthly: { founder: 0 } },
    credits: 1000,
    projects: { active: 1 },
    cta: 'Start Building',
    features: [
      { label: creditsFeatureLabel(1000) },
      { label: 'LLM mistakes are on us — fixes are free' },
      { label: 'Live preview' },
      { label: 'Download source via the CLI' },
    ],
    note: "Build first, account after. We'll prompt you to sign up once the AI has drafted your build plan.",
  },
  {
    id: 'starter',
    name: 'Indie',
    pricing: { annual: { founder: 12, full: 20 }, monthly: { founder: 16, full: 27 } },
    credits: 2000,
    projects: { active: -1 },
    slotCap: 1337,
    slotsFilled: 0,
    cta: 'Subscribe',
    features: [
      { label: creditsFeatureLabel(2000) },
      { label: 'All models available' },
      { label: 'One-click deploy', wip: 'Deploy your build to our CDN with a single click. Core deploy pipeline is wired; UI is in active development.' },
    ],
  },
  {
    id: 'builder',
    name: 'Builder',
    pricing: { annual: { founder: 25, full: 40 }, monthly: { founder: 33, full: 53 } },
    credits: 8000,
    projects: { active: 25 },
    slotCap: 1337,
    slotsFilled: 0,
    highlighted: true,
    cta: 'Subscribe',
    features: [
      { label: creditsFeatureLabel(8000) },
      { label: 'All models available' },
      { label: 'Custom domains', wip: 'Bring your own domain and deploy builds to it. Cloudflare + CDN infrastructure is live; self-serve UI is in development.' },
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    pricing: { annual: { founder: 49, full: 99 }, monthly: { founder: 65, full: 132 } },
    credits: 25000,
    projects: { active: -1 },
    slotCap: 1337,
    slotsFilled: 0,
    cta: 'Go Pro',
    features: [
      { label: creditsFeatureLabel(25000) },
      { label: 'Custom domains', wip: 'Bring your own domain. Infrastructure live; self-serve UI in development.' },
      { label: 'Early access to new models', wip: "First in line for new provider integrations. We're continuously adding models; formal early-access program is in development." },
    ],
  },
];

// Teams lives outside DEFAULT_TIERS because /pricing renders it in a
// separate section from the tier grid. /checkout looks it up via
// findDefaultTier when someone deep-links to ?plan=teams.
export const DEFAULT_TEAMS_TIER: TierRenderable = {
  id: 'teams',
  name: 'Teams',
  pricing: { annual: { founder: 149, full: 299 }, monthly: { founder: 199, full: 399 } },
  credits: 125000,
  projects: { active: -1 },
  slotCap: 337,
  slotsFilled: 0,
  cta: 'Subscribe to Teams',
  features: [
    { label: 'Everything in Pro' },
    { label: creditsFeatureLabel(125000, true) },
    { label: 'Shared team workspace' },
    { label: 'Real-time collaboration' },
    { label: 'Shared credit pool across seats' },
  ],
};

export function findDefaultTier(planId: string): TierRenderable | null {
  if (planId === 'teams') return DEFAULT_TEAMS_TIER;
  return DEFAULT_TIERS.find((t) => t.id === planId) ?? null;
}

// Defensive numeric coercion for Convex-sourced fields. Plan/config rows
// written before a v.int64 → v.number schema migration can surface as
// BigInt to the client even though the current schema declares them as
// numbers; Number() converts those without throwing, while regular
// numbers pass through. Caught the /pricing#promos crash on dev where
// Math.round(bigint) fired "Cannot convert a BigInt value to a number".
function numOr(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  const num = Number(v);
  return Number.isFinite(num) ? num : fallback;
}

// ─── Convex row → renderable tier ─────────────────────────────────────
type ConvexPlanRow = {
  planId: string;
  name: string;
  priceCents?: number;
  monthlyCredits?: number;
  priceMonthlyFounderCents?: number;
  priceMonthlyFullCents?: number;
  priceAnnualFounderCents?: number;
  priceAnnualFullCents?: number;
  activeProjectCap?: number;
  slotCap?: number;
  slotsFilled?: number;
  cta?: string;
  note?: string;
  highlighted?: boolean;
  isVisible?: boolean;
  isTeam?: boolean;
  sortOrder?: number;
  features?: TierFeature[];
};

export function convexPlanToTier(p: ConvexPlanRow): TierRenderable {
  const monthlyFounderDollars = numOr(p.priceMonthlyFounderCents) / 100;
  const monthlyFullDollars = p.priceMonthlyFullCents != null
    ? numOr(p.priceMonthlyFullCents) / 100
    : undefined;
  const annualFounderDollars = numOr(p.priceAnnualFounderCents) / 100;
  const annualFullDollars = p.priceAnnualFullCents != null
    ? numOr(p.priceAnnualFullCents) / 100
    : undefined;

  return {
    id: p.planId,
    name: p.name,
    pricing: {
      annual: { founder: annualFounderDollars, full: annualFullDollars },
      monthly: { founder: monthlyFounderDollars, full: monthlyFullDollars },
    },
    credits: numOr(p.monthlyCredits),
    projects: { active: numOr(p.activeProjectCap) },
    slotCap: p.slotCap != null ? numOr(p.slotCap) : undefined,
    slotsFilled: p.slotsFilled != null ? numOr(p.slotsFilled) : undefined,
    cta: p.cta ?? 'Subscribe',
    highlighted: p.highlighted,
    features: (p.features ?? []).flatMap((feature) => {
      if (!(feature.label in LEGACY_FEATURE_COPY)) return [feature];
      const label = LEGACY_FEATURE_COPY[feature.label];
      return label ? [{ ...feature, label }] : [];
    }),
    note: p.note,
  };
}

// Resolve Convex plans into tiers + a teams-bucket. Falls back to
// provided defaults when the Convex query is empty / still loading.
export function resolveTiers(
  rows: ConvexPlanRow[] | undefined,
  fallbackTiers: TierRenderable[],
  fallbackTeam: { pricing: TierPricing; slotCap: number; slotsFilled: number },
) {
  if (!rows || rows.length === 0) {
    return {
      tiers: fallbackTiers,
      teamsPricing: fallbackTeam.pricing,
      teamsSlotCap: fallbackTeam.slotCap,
      teamsSlotsFilled: fallbackTeam.slotsFilled,
    };
  }

  const visible = rows.filter((r) => r.isVisible !== false);
  const teamRow = visible.find((r) => r.isTeam);
  const tierRows = visible.filter((r) => !r.isTeam);

  const tiers = tierRows
    .slice()
    .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
    .map(convexPlanToTier);

  const teamsPricing = teamRow ? convexPlanToTier(teamRow).pricing : fallbackTeam.pricing;
  const teamsSlotCap = teamRow?.slotCap ?? fallbackTeam.slotCap;
  const teamsSlotsFilled = teamRow?.slotsFilled ?? fallbackTeam.slotsFilled;

  return { tiers, teamsPricing, teamsSlotCap, teamsSlotsFilled };
}

export function resolveConfig(
  row: Partial<PricingConfigResolved> | undefined,
): PricingConfigResolved {
  const merged = { ...DEFAULT_CONFIG, ...(row ?? {}) };
  return {
    ...merged,
    annualBonusPct: numOr(merged.annualBonusPct, DEFAULT_CONFIG.annualBonusPct),
    annualDiscountCopy: LEGACY_ANNUAL_COPY.has(merged.annualDiscountCopy)
      ? DEFAULT_CONFIG.annualDiscountCopy
      : merged.annualDiscountCopy,
    founderBannerTitle: merged.founderBannerTitle === LEGACY_FOUNDER_TITLE
      ? DEFAULT_CONFIG.founderBannerTitle
      : merged.founderBannerTitle,
    founderBannerCopy: merged.founderBannerCopy === LEGACY_FOUNDER_COPY
      ? DEFAULT_CONFIG.founderBannerCopy
      : merged.founderBannerCopy,
  };
}

export function resolveFaq(
  rows: Array<{ question: string; answer: string }> | undefined,
  fallback: FaqRenderable[],
): FaqRenderable[] {
  if (!rows || rows.length === 0) return fallback;
  return rows.map((r) => ({ q: r.question, a: r.answer }));
}
