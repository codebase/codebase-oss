import { describe, it, expect } from 'vitest';
import { estimateBuildCost, analyzeComplexity, __internals } from '../services/costEstimator.js';

const CHEAP_PRICING = { inputCostPerMtok: 0.10, outputCostPerMtok: 0.40 };
const EXPENSIVE_PRICING = { inputCostPerMtok: 5.0, outputCostPerMtok: 25.0 };

describe('analyzeComplexity', () => {
  it('classifies short bug fixes as simple', () => {
    expect(analyzeComplexity('fix the typo in the header')).toBe('simple');
    expect(analyzeComplexity('change the primary color to blue')).toBe('simple');
  });

  it('classifies single-component requests as medium', () => {
    expect(analyzeComplexity('add a contact form with email validation')).toBe('medium');
  });

  it('classifies multi-feature requests as complex', () => {
    expect(analyzeComplexity(
      'build a dashboard with charts, a user table, login, and a settings page',
    )).toBe('complex');
  });

  it('classifies full-stack/multi-page requests as large', () => {
    expect(analyzeComplexity(
      'full-stack app: multi-page site with authentication, database, API endpoints, dashboard, charts, and a CRUD admin panel with real-time updates',
    )).toBe('large');
  });

  it('defaults to medium on empty/invalid input', () => {
    expect(analyzeComplexity('')).toBe('medium');
    expect(analyzeComplexity(null as any)).toBe('medium');
  });
});

describe('estimateBuildCost — shape', () => {
  it('returns the documented range shape with low/mid/high', () => {
    const est = estimateBuildCost({
      prompt: 'add a contact form',
      model: 'cheap-model',
      pricing: CHEAP_PRICING,
    });
    expect(est).toMatchObject({
      estimatedTurns: { low: expect.any(Number), mid: expect.any(Number), high: expect.any(Number) },
      estimatedTokens: { input: expect.any(Number), output: expect.any(Number) },
      estimatedCost: { low: expect.any(Number), mid: expect.any(Number), high: expect.any(Number) },
      estimatedCredits: { low: expect.any(Number), mid: expect.any(Number), high: expect.any(Number) },
      estimatedTime: { low: expect.any(Number), high: expect.any(Number) },
      model: 'cheap-model',
      complexity: expect.any(String),
      confidence: 'low',
    });
    expect(est.estimatedTurns.low).toBeLessThan(est.estimatedTurns.high);
    expect(est.estimatedCost.low).toBeLessThan(est.estimatedCost.high);
  });

  it('produces higher credits on an expensive model than a cheap one, all else equal', () => {
    const prompt = 'add a dashboard with charts';
    const cheap = estimateBuildCost({ prompt, model: 'm-cheap', pricing: CHEAP_PRICING });
    const dear  = estimateBuildCost({ prompt, model: 'm-dear',  pricing: EXPENSIVE_PRICING });
    expect(dear.estimatedCredits.mid).toBeGreaterThan(cheap.estimatedCredits.mid);
  });

  it('produces higher estimates for larger complexity tiers', () => {
    const simple = estimateBuildCost({ prompt: 'fix typo', model: 'm', pricing: CHEAP_PRICING });
    const large  = estimateBuildCost({
      prompt: 'full-stack multi-page app with authentication, CRUD, database, dashboard, charts',
      model: 'm',
      pricing: CHEAP_PRICING,
    });
    expect(large.estimatedTurns.mid).toBeGreaterThan(simple.estimatedTurns.mid);
    expect(large.estimatedCredits.mid).toBeGreaterThan(simple.estimatedCredits.mid);
  });

  it('complexity markers multiply the estimate beyond the keyword tier', () => {
    // Same keyword density, but the second prompt adds the full-stack marker.
    const a = estimateBuildCost({ prompt: 'add a form and a table', model: 'm', pricing: CHEAP_PRICING });
    const b = estimateBuildCost({ prompt: 'add a form and a table in a full-stack app', model: 'm', pricing: CHEAP_PRICING });
    expect(b.estimatedTurns.mid).toBeGreaterThan(a.estimatedTurns.mid);
  });

  it('respects calibrationFactor: 0.8 calibration reduces the estimate', () => {
    const base = estimateBuildCost({ prompt: 'add a dashboard', model: 'm', pricing: CHEAP_PRICING });
    const calibrated = estimateBuildCost({
      prompt: 'add a dashboard', model: 'm', pricing: CHEAP_PRICING, calibrationFactor: 0.8,
    });
    expect(calibrated.estimatedTurns.mid).toBeLessThanOrEqual(base.estimatedTurns.mid);
    expect(calibrated.confidence).toBe('medium');
  });

  it('incorporates project file count into input tokens', () => {
    const none = estimateBuildCost({ prompt: 'add a form', model: 'm', pricing: CHEAP_PRICING, projectFileCount: 0 });
    const many = estimateBuildCost({ prompt: 'add a form', model: 'm', pricing: CHEAP_PRICING, projectFileCount: 100 });
    expect(many.estimatedTokens.input).toBeGreaterThan(none.estimatedTokens.input);
  });

  it('incorporates attached skill token costs', () => {
    const none = estimateBuildCost({ prompt: 'add a form', model: 'm', pricing: CHEAP_PRICING });
    const skilled = estimateBuildCost({
      prompt: 'add a form', model: 'm', pricing: CHEAP_PRICING,
      attachedSkills: [{ tokenCost: 4000 }, 2000],
    });
    expect(skilled.estimatedTokens.input).toBeGreaterThan(none.estimatedTokens.input);
  });

  it('incorporates conversation history', () => {
    const none = estimateBuildCost({ prompt: 'add a form', model: 'm', pricing: CHEAP_PRICING });
    const deep = estimateBuildCost({
      prompt: 'add a form', model: 'm', pricing: CHEAP_PRICING,
      conversationHistory: [
        { content: 'x'.repeat(4000) },
        { content: 'y'.repeat(4000) },
      ],
    });
    expect(deep.estimatedTokens.input).toBeGreaterThan(none.estimatedTokens.input);
  });

  it('throws when pricing is missing or malformed', () => {
    expect(() => estimateBuildCost({ prompt: 'x', model: 'm', pricing: null as any })).toThrow();
    expect(() => estimateBuildCost({ prompt: 'x', model: 'm', pricing: {} as any })).toThrow();
  });

  it('never returns estimatedTurns below 1', () => {
    const est = estimateBuildCost({
      prompt: 'fix', model: 'm', pricing: CHEAP_PRICING, calibrationFactor: 0.01,
    });
    expect(est.estimatedTurns.mid).toBeGreaterThanOrEqual(1);
    expect(est.estimatedTurns.low).toBeGreaterThanOrEqual(1);
  });
});

describe('costEstimator internals', () => {
  it('tokensFromText uses ~4 chars per token', () => {
    expect(__internals.tokensFromText('hello world')).toBeCloseTo(3, 0);
    expect(__internals.tokensFromText('')).toBe(0);
  });

  it('complexityMultiplier caps at 3', () => {
    const prompt = 'full-stack multi-page real-time e-commerce CRUD dashboard with authentication';
    const mult = __internals.complexityMultiplier(prompt);
    expect(mult).toBeLessThanOrEqual(3);
    expect(mult).toBeGreaterThan(1.5);
  });
});
