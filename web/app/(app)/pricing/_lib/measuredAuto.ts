// Measured Codebase Auto build costs for the /pricing copy.
//
// The page once said "a typical Auto build is about 140 credits", a figure
// derived from a token budget rather than from bills. Every build-cost claim
// is now produced here from the usage stats fetched at request time, and the
// hand-typed sentence (still present in seeded Convex rows and older plan
// bullets) is rewritten on the way to the screen.
import type { AutoBuildStats } from '@/lib/modelUsage';
import { approxBuilds, type FaqRenderable, type TierRenderable } from './config';

export const MODELS_LINK = { href: '/models', label: 'See every model' } as const;
export const MEASURED_FALLBACK = 'Typical build costs are measured on the models page.';
const FALLBACK_CLAUSE = 'typical build costs are measured on the models page';

const LEGACY_SENTENCE = /A typical Codebase Auto build is about [\d,]+ credits\./g;
const LEGACY_CLAUSE = /a typical build is about [\d,]+ credits/g;
const FALLBACK_SENTENCE = new RegExp(MEASURED_FALLBACK.replace(/[.]/g, '\\.'), 'g');
const CREDITS_BULLET = /^([\d,]+) (shared )?credits a month(?: — about [\d,]+ builds)?$/;

const n = (value: number) => value.toLocaleString('en-US');

/** Standalone sentence for FAQ answers. */
export function autoBuildSentence(stats: AutoBuildStats | null): string {
  if (!stats) return MEASURED_FALLBACK;
  return `Over the last ${stats.windowDays} days, half of Codebase Auto builds cost ${n(stats.median)} credits or less; `
    + `the middle half ran ${n(stats.p25)}–${n(stats.p75)} credits (measured from ${n(stats.builds)} builds).`;
}

/** Mid-sentence clause, for copy that continues after a dash. */
export function autoBuildClause(stats: AutoBuildStats | null): string {
  if (!stats) return FALLBACK_CLAUSE;
  return `half of its builds over the last ${stats.windowDays} days cost ${n(stats.median)} credits or less `
    + `(middle half ${n(stats.p25)}–${n(stats.p75)} credits)`;
}

/** Rewrites every build-cost claim in the FAQ, linking the models page where one appeared. */
export function applyMeasuredAutoClaims(items: FaqRenderable[], stats: AutoBuildStats | null): FaqRenderable[] {
  return items.map((item) => {
    const claims = [LEGACY_SENTENCE, LEGACY_CLAUSE, FALLBACK_SENTENCE];
    if (!claims.some((pattern) => new RegExp(pattern.source).test(item.a))) return item;
    const a = item.a
      .replace(LEGACY_SENTENCE, autoBuildSentence(stats))
      .replace(LEGACY_CLAUSE, autoBuildClause(stats))
      .replace(FALLBACK_SENTENCE, autoBuildSentence(stats));
    return { ...item, a, link: MODELS_LINK };
  });
}

/** "1,000 credits a month — about 66 builds" from the measured median; no claim without one. */
export function measuredBuildsLabel(label: string, stats: AutoBuildStats | null): string {
  const match = label.match(CREDITS_BULLET);
  if (!match) return label;
  const grant = match[1] ?? '0';
  const credits = Number(grant.replace(/,/g, ''));
  const base = `${grant} ${match[2] ?? ''}credits a month`;
  if (!stats) return base;
  return `${base} — about ${n(approxBuilds(credits, stats.median))} builds`;
}

export function withMeasuredBuildCounts(tiers: TierRenderable[], stats: AutoBuildStats | null): TierRenderable[] {
  return tiers.map((tier) => ({
    ...tier,
    features: tier.features.map((feature) => ({ ...feature, label: measuredBuildsLabel(feature.label, stats) })),
  }));
}

const HERO_FREE_BUILDS = /Free (?:gets you about [\d,]+ builds|covers your first builds);/;
const FREE_GRANT_CREDITS = 1000;

/**
 * The pricing hero's "Free gets you about N builds" from the measured median
 * and the Free grant. The seed copy makes no count claim ("Free covers your
 * first builds"); without a measurement that is what renders.
 */
export function measuredHeroSubtitle(subtitle: string, stats: AutoBuildStats | null, freeCredits = FREE_GRANT_CREDITS): string {
  if (!HERO_FREE_BUILDS.test(subtitle)) return subtitle;
  if (!stats) return subtitle.replace(HERO_FREE_BUILDS, 'Free covers your first builds;');
  return subtitle.replace(HERO_FREE_BUILDS, `Free gets you about ${n(approxBuilds(freeCredits, stats.median))} builds;`);
}
