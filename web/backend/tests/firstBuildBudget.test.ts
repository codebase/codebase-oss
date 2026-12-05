/**
 * First-build budget (model-loop speed, 2026-10-01): production first builds
 * on d4f wrote 2,100–3,900 lines across 10–16 files and ran until the 7-minute
 * wrap-up nudge. "Ship a complete product" set no ceiling; the budget does,
 * and the wrap-up file budget follows it so the two never disagree.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  FIRST_BUILD_BUDGET_DEFAULTS,
  resolveFirstBuildBudget,
  wrapUpFileBudgetFor,
} from '../agent/firstBuildBudget.js';
import { firstBuildScope } from '../agent/prompts/scope.js';
import { resolveWrapUpPolicy, WRAP_UP_DEFAULTS } from '../agent/wrapUpPolicy.js';

const saved = { ...process.env };
afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('FIRST_BUILD_') || key.startsWith('BUILD_WRAP_UP_')) delete process.env[key];
  }
  Object.assign(process.env, saved);
});

describe('resolveFirstBuildBudget', () => {
  it('defaults to a focused first build', () => {
    expect(resolveFirstBuildBudget()).toEqual({ files: 12, lines: 1500 });
    expect(resolveFirstBuildBudget()).toEqual(FIRST_BUILD_BUDGET_DEFAULTS);
  });

  it('reads env overrides and ignores invalid values', () => {
    process.env.FIRST_BUILD_FILE_BUDGET = '8';
    process.env.FIRST_BUILD_LINE_BUDGET = 'lots';
    expect(resolveFirstBuildBudget()).toEqual({ files: 8, lines: 1500 });
    process.env.FIRST_BUILD_LINE_BUDGET = '900';
    process.env.FIRST_BUILD_FILE_BUDGET = '0';
    expect(resolveFirstBuildBudget()).toEqual({ files: 12, lines: 900 });
  });
});

describe('firstBuildScope', () => {
  it('states the budget as a concrete ceiling and keeps the quality bars', () => {
    const text = firstBuildScope({ files: 12, lines: 1500 });
    expect(text).toContain('## This turn: first build — ship the core experience');
    expect(text).toContain('at most 12 files');
    expect(text).toContain('about 1500 lines');
    expect(text).not.toContain('ship a complete product');
    for (const bar of ['**A real name and identity.**', '**Realistic seed data.**', '**Every state designed.**', '**Responsive.**', '**Polish.**', '**Every visible control works.**']) {
      expect(text).toContain(bar);
    }
  });

  it('tells the model to plan briefly and write, not to re-read inlined files', () => {
    const text = firstBuildScope({ files: 12, lines: 1500 });
    expect(text).toMatch(/Plan in one sentence, then write/);
    expect(text).toMatch(/already shown in this prompt/);
  });

  // The first two production builds under the budget (2026-10-02, d3787fb5 and
  // 903613d3) kept every scaffold file intact and stayed inside the budget, yet
  // both shipped pages that subscribed to the store before creating the
  // elements and handlers the subscriber used. The budget caps scope; it must
  // say so, and name the load-order rule the broken pages violated.
  it('names the load-order rule a page must follow so its first paint runs', () => {
    const text = firstBuildScope({ files: 12, lines: 1500 });
    expect(text).toContain('**Wire in load order.**');
    expect(text).toMatch(/caps scope, not care/);
    expect(text).toMatch(/before the statement that first uses it/);
    expect(text).toMatch(/fires immediately .* last statement/);
    expect(text).not.toMatch(/Do not deliberate over architecture/);
  });

  it('renders whatever budget it is given', () => {
    expect(firstBuildScope({ files: 6, lines: 800 })).toContain('at most 6 files and about 800 lines');
  });
});

describe('wrap-up file budget alignment', () => {
  it('gives the wrap-up policy headroom above the prompt budget, never less', () => {
    expect(wrapUpFileBudgetFor({ files: 12 })).toBe(18);
    expect(wrapUpFileBudgetFor({ files: 4 })).toBe(6);
    expect(wrapUpFileBudgetFor({ files: 1 })).toBeGreaterThan(1);
    expect(WRAP_UP_DEFAULTS.initial.fileBudget).toBe(wrapUpFileBudgetFor(FIRST_BUILD_BUDGET_DEFAULTS));
  });

  it('follows the first-build env budget unless the wrap-up budget is set explicitly', () => {
    process.env.FIRST_BUILD_FILE_BUDGET = '8';
    expect(resolveWrapUpPolicy({ isFollowUp: false }).fileBudget).toBe(12);
    // Follow-ups keep their own, wider budget: they edit an existing app.
    expect(resolveWrapUpPolicy({ isFollowUp: true }).fileBudget).toBe(WRAP_UP_DEFAULTS.followUp.fileBudget);
    process.env.BUILD_WRAP_UP_FILE_BUDGET = '30';
    expect(resolveWrapUpPolicy({ isFollowUp: false }).fileBudget).toBe(30);
  });
});
