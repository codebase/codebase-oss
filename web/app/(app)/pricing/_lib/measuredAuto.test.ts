import { describe, expect, it } from 'vitest';
import {
  MEASURED_FALLBACK,
  MODELS_LINK,
  applyMeasuredAutoClaims,
  autoBuildClause,
  autoBuildSentence,
  measuredBuildsLabel,
  measuredHeroSubtitle,
  withMeasuredBuildCounts,
} from './measuredAuto';
import { DEFAULT_TIERS, approxBuilds } from './config';

const STATS = { builds: 163, median: 15, p25: 3, p75: 43, p90: 100, max: 400, windowDays: 90 };

describe('autoBuildSentence', () => {
  it('states the measured median, middle half and sample size', () => {
    expect(autoBuildSentence(STATS)).toBe(
      'Over the last 90 days, half of Codebase Auto builds cost 15 credits or less; the middle half ran 3–43 credits (measured from 163 builds).',
    );
    expect(autoBuildClause(STATS)).toBe('half of its builds over the last 90 days cost 15 credits or less (middle half 3–43 credits)');
  });

  it('falls back to the models page when nothing is measured', () => {
    expect(autoBuildSentence(null)).toBe(MEASURED_FALLBACK);
    expect(autoBuildClause(null)).toBe('typical build costs are measured on the models page');
    expect(MODELS_LINK).toEqual({ href: '/models', label: 'See every model' });
  });
});

describe('applyMeasuredAutoClaims', () => {
  const legacy = [
    { q: 'How do credits work?', a: 'Builds cost credits (1 credit = $0.001). A typical Codebase Auto build is about 140 credits. QA failures are free.' },
    { q: 'What is Auto?', a: 'Codebase Auto is the default — a typical build is about 140 credits. It routes each task.' },
    { q: 'Seeded later', a: 'Builds cost credits. Typical build costs are measured on the models page. QA failures are free.' },
    { q: 'Untouched', a: 'Credits never expire.' },
  ];

  it('replaces every hand-typed claim with the measured sentence and links the models page', () => {
    const out = applyMeasuredAutoClaims(legacy, STATS);
    expect(out[0]!).toEqual({
      q: 'How do credits work?',
      a: `Builds cost credits (1 credit = $0.001). ${autoBuildSentence(STATS)} QA failures are free.`,
      link: MODELS_LINK,
    });
    expect(out[1]!.a).toBe(`Codebase Auto is the default — ${autoBuildClause(STATS)}. It routes each task.`);
    expect(out[2]!.a).toBe(`Builds cost credits. ${autoBuildSentence(STATS)} QA failures are free.`);
    expect(out[3]!).toEqual(legacy[3]);
    expect(JSON.stringify(out)).not.toMatch(/140/);
  });

  it('replaces the claims with the models-page fallback when stats are unavailable', () => {
    const out = applyMeasuredAutoClaims(legacy, null);
    expect(out[0]!.a).toBe(`Builds cost credits (1 credit = $0.001). ${MEASURED_FALLBACK} QA failures are free.`);
    expect(out[0]!.link).toEqual(MODELS_LINK);
    expect(out[1]!.a).toBe('Codebase Auto is the default — typical build costs are measured on the models page. It routes each task.');
    expect(out[3]!.link).toBeUndefined();
    expect(JSON.stringify(out)).not.toMatch(/140/);
  });
});

describe('measuredBuildsLabel', () => {
  it('derives the build count on credit bullets from the measured median', () => {
    expect(measuredBuildsLabel('1,000 credits a month', STATS)).toBe('1,000 credits a month — about 66 builds');
    expect(measuredBuildsLabel('125,000 shared credits a month', STATS)).toBe('125,000 shared credits a month — about 8,333 builds');
    expect(measuredBuildsLabel('2,000 credits a month — about 14 builds', STATS)).toBe('2,000 credits a month — about 133 builds');
    expect(approxBuilds(1000, STATS.median)).toBe(66);
  });

  it('drops the build claim when nothing is measured and leaves other bullets alone', () => {
    expect(measuredBuildsLabel('8,000 credits a month — about 57 builds', null)).toBe('8,000 credits a month');
    expect(measuredBuildsLabel('All models available', STATS)).toBe('All models available');
  });

  it('rewrites every tier bullet, including seeded legacy copy', () => {
    const tiers = withMeasuredBuildCounts(DEFAULT_TIERS, STATS);
    expect(tiers.find((t) => t.id === 'free')?.features[0]?.label).toBe('1,000 credits a month — about 66 builds');
    expect(withMeasuredBuildCounts(DEFAULT_TIERS, null).every((t) => !t.features.some((f) => /about [\d,]+ builds/.test(f.label)))).toBe(true);
  });
});

describe('measuredHeroSubtitle', () => {
  const subtitle = "Every plan is a monthly credit grant. Free gets you about 7 builds; pick a bigger model when you want.";

  it('derives the Free build count from the grant and the measured median', () => {
    expect(measuredHeroSubtitle(subtitle, STATS)).toBe(
      `Every plan is a monthly credit grant. Free gets you about ${approxBuilds(1000, STATS.median)} builds; pick a bigger model when you want.`,
    );
    expect(measuredHeroSubtitle(subtitle, STATS)).not.toContain('about 7 builds');
  });

  it('makes no count claim without a measurement and leaves other copy alone', () => {
    expect(measuredHeroSubtitle(subtitle, null)).toBe(
      'Every plan is a monthly credit grant. Free covers your first builds; pick a bigger model when you want.',
    );
    expect(measuredHeroSubtitle('Plain subtitle.', STATS)).toBe('Plain subtitle.');
  });

  it('fills the count into the no-claim seed copy', () => {
    const seed = 'Grants. Free covers your first builds; pick a bigger model.';
    expect(measuredHeroSubtitle(seed, STATS)).toBe(`Grants. Free gets you about ${approxBuilds(1000, STATS.median)} builds; pick a bigger model.`);
    expect(measuredHeroSubtitle(seed, null)).toBe(seed);
  });
});
