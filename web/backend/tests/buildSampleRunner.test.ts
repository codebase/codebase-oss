import { describe, expect, it } from 'vitest';
// @ts-expect-error JS module imported into TS test
import {
  SUCCESS_RATE_GATE_PCT,
  aggregateBuildSample,
  classifyOutcome,
  filterResumedPlan,
  parseJsonlRecords,
  planSampleMatrix,
} from '../scripts/build-sample-runner.mjs';

const CASES = [
  { id: 'vanilla-landing', scaffold: 'scaffold-vanilla', prompt: 'Build a landing page.', expectedIntent: 'landing page', timeoutMin: 8 },
  { id: 'react-dashboard', scaffold: 'scaffold-react', prompt: 'Build a dashboard.', expectedIntent: 'dashboard', timeoutMin: 12 },
  { id: 'next-docs', scaffold: 'scaffold-next', prompt: 'Build a docs page.', expectedIntent: 'docs page', timeoutMin: 14 },
];

const MODELS = ['deepseek-v4-flash', 'zai-glm-4.7'];

describe('build sample runner planning', () => {
  it('distributes --sample round-robin across model×case combos', () => {
    const plan = planSampleMatrix({ models: MODELS, cases: CASES, sample: 8 });
    expect(plan).toHaveLength(8);

    // First full cycle covers every combo once before any repeats.
    const firstCycle = plan.slice(0, 6).map((item) => `${item.model}|${item.caseId}`);
    expect(new Set(firstCycle).size).toBe(6);
    expect(plan.slice(0, 6).every((item) => item.iteration === 1)).toBe(true);
    expect(plan.slice(6).every((item) => item.iteration === 2)).toBe(true);

    // Per-combo counts differ by at most one.
    const counts = new Map<string, number>();
    for (const item of plan) {
      const key = `${item.model}|${item.caseId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const values = [...counts.values()];
    expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
  });

  it('covers every model before repeating any combo (models cycle fastest)', () => {
    // The gate is "across all supported models" — a sample smaller than the
    // full matrix must still touch each model.
    const manyModels = ['m1', 'm2', 'm3', 'm4', 'm5'];
    const plan = planSampleMatrix({ models: manyModels, cases: CASES, sample: 5 });
    expect(new Set(plan.map((item) => item.model)).size).toBe(5);
  });

  it('carries case metadata and a stable prompt hash into each plan entry', () => {
    const plan = planSampleMatrix({ models: ['deepseek-v4-flash'], cases: CASES, sample: 6 });
    const first = plan[0];
    expect(first.scaffoldId).toBe('scaffold-vanilla');
    expect(first.timeoutMin).toBe(8);
    expect(first.promptHash).toMatch(/^[0-9a-f]{12}$/);
    expect(plan[3].promptHash).toBe(first.promptHash); // same case → same hash
    expect(plan[1].promptHash).not.toBe(first.promptHash);
  });

  it('lets --repeat override --sample as models×cases×repeat', () => {
    const plan = planSampleMatrix({ models: MODELS, cases: CASES, sample: 100, repeat: 2 });
    expect(plan).toHaveLength(MODELS.length * CASES.length * 2);
    expect(plan.at(-1)?.iteration).toBe(2);
  });

  it('rejects empty model or case lists', () => {
    expect(() => planSampleMatrix({ models: [], cases: CASES, sample: 4 })).toThrow('model');
    expect(() => planSampleMatrix({ models: MODELS, cases: [], sample: 4 })).toThrow('case');
  });
});

describe('build sample runner resume filtering', () => {
  it('skips (model, caseId, iteration) tuples already recorded', () => {
    const plan = planSampleMatrix({ models: MODELS, cases: CASES, sample: 12 });
    const records = [
      { model: 'deepseek-v4-flash', caseId: 'vanilla-landing', iteration: 1, outcome: 'success' },
      { model: 'zai-glm-4.7', caseId: 'next-docs', iteration: 2, outcome: 'timeout' },
    ];
    const remaining = filterResumedPlan(plan, records);
    expect(remaining).toHaveLength(10);
    expect(remaining.some((item) => item.model === 'deepseek-v4-flash' && item.caseId === 'vanilla-landing' && item.iteration === 1)).toBe(false);
    expect(remaining.some((item) => item.model === 'zai-glm-4.7' && item.caseId === 'next-docs' && item.iteration === 2)).toBe(false);
    // Other iterations of the same combo still run.
    expect(remaining.some((item) => item.model === 'deepseek-v4-flash' && item.caseId === 'vanilla-landing' && item.iteration === 2)).toBe(true);
  });

  it('parses jsonl and skips blank or truncated lines', () => {
    const text = [
      JSON.stringify({ model: 'm1', caseId: 'c1', iteration: 1, outcome: 'success' }),
      '',
      '{"model":"m1","caseId":"c1","iteration":2,"outco', // truncated by a hard kill
      JSON.stringify({ model: 'm1', caseId: 'c2', iteration: 1, outcome: 'failed' }),
    ].join('\n');
    const records = parseJsonlRecords(text);
    expect(records).toHaveLength(2);
    expect(records[1].caseId).toBe('c2');
  });
});

describe('build sample runner aggregation', () => {
  const record = (overrides: Record<string, unknown>) => ({
    model: 'deepseek-v4-flash',
    scaffoldId: 'scaffold-vanilla',
    caseId: 'vanilla-landing',
    iteration: 1,
    outcome: 'success',
    durationMs: 60_000,
    ...overrides,
  });

  it('maps exit codes to outcomes', () => {
    expect(classifyOutcome(0, false)).toBe('success');
    expect(classifyOutcome(1, false)).toBe('failed');
    expect(classifyOutcome(2, false)).toBe('fatal');
    expect(classifyOutcome(null, true)).toBe('timeout');
  });

  it('passes the 95% gate at the boundary and fails just below it', () => {
    const passing = [
      ...Array.from({ length: 95 }, (_, i) => record({ iteration: i + 1 })),
      ...Array.from({ length: 5 }, (_, i) => record({ iteration: 100 + i, outcome: 'failed', exitCode: 1 })),
    ];
    const pass = aggregateBuildSample(passing);
    expect(pass.total).toBe(100);
    expect(pass.successRatePct).toBe(SUCCESS_RATE_GATE_PCT);
    expect(pass.gate.pass).toBe(true);

    const failing = aggregateBuildSample([...passing, record({ iteration: 200, outcome: 'timeout', exitCode: null })]);
    expect(failing.successRatePct).toBeLessThan(SUCCESS_RATE_GATE_PCT);
    expect(failing.gate.pass).toBe(false);
    expect(failing.byOutcome).toEqual({ success: 95, failed: 5, timeout: 1 });
  });

  it('breaks success rates down per model and per scaffold', () => {
    const aggregate = aggregateBuildSample([
      record({}),
      record({ model: 'zai-glm-4.7', scaffoldId: 'scaffold-react', caseId: 'react-dashboard', outcome: 'failed', exitCode: 1 }),
      record({ model: 'zai-glm-4.7', scaffoldId: 'scaffold-react', caseId: 'react-dashboard', iteration: 2 }),
    ]);
    expect(aggregate.perModel['deepseek-v4-flash']).toMatchObject({ total: 1, successes: 1, successRatePct: 100 });
    expect(aggregate.perModel['zai-glm-4.7']).toMatchObject({ total: 2, successes: 1, successRatePct: 50 });
    expect(aggregate.perScaffold['scaffold-react']).toMatchObject({ total: 2, successes: 1 });
  });

  it('computes P50/P95 duration per scaffold', () => {
    const aggregate = aggregateBuildSample(
      Array.from({ length: 20 }, (_, i) => record({ iteration: i + 1, durationMs: (i + 1) * 1000 })),
    );
    expect(aggregate.durationByScaffold['scaffold-vanilla']).toEqual({ p50Ms: 10_000, p95Ms: 19_000 });
  });

  it('does not pass the gate on an empty sample', () => {
    const aggregate = aggregateBuildSample([]);
    expect(aggregate.total).toBe(0);
    expect(aggregate.gate.pass).toBe(false);
  });
});
