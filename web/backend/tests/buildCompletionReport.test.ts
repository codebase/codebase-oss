/**
 * The completion summary and changed-file list an API agent reads back from
 * GET /api/v1/builds/:id/status. They are persisted in lastBuildOutcome, so
 * they must stay small and plain: no control characters, bounded length.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BUILD_SUMMARY_MAX_CHARS,
  CHANGED_FILES_MAX,
  completedOutcomeReport,
  sanitizeBuildSummary,
  // @ts-expect-error JS module without types
} from '../lib/buildCompletionReport.js';

const readSource = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

describe('build turn wiring', () => {
  it('hands the completion summary to the terminal outcome, only for completed builds', () => {
    const handlers = readSource('../agent/nativeStream/completionHandlers.js');
    expect(handlers).toMatch(/run\.completionSummary = summary;/);

    const buildRun = readSource('../agent/buildRun.js');
    const outcome = buildRun.slice(buildRun.indexOf('session.lastBuildOutcome = {'));
    expect(outcome).toMatch(/status === 'completed'\s*\?\s*completedOutcomeReport\(\{ summary: run\.completionSummary, files \}\)/);
  });
});

describe('sanitizeBuildSummary', () => {
  it('keeps ordinary text', () => {
    expect(sanitizeBuildSummary('Built a todo app with local storage.')).toBe('Built a todo app with local storage.');
  });

  it('strips control characters and collapses whitespace', () => {
    expect(sanitizeBuildSummary('  Built\u0000 a\u001b[31m app\n\nwith\ttabs\u007f  ')).toBe('Built a[31m app with tabs');
  });

  it('caps the length with an ellipsis', () => {
    const out = sanitizeBuildSummary('word '.repeat(400));
    expect(out.length).toBeLessThanOrEqual(BUILD_SUMMARY_MAX_CHARS);
    expect(BUILD_SUMMARY_MAX_CHARS).toBe(600);
    expect(out.endsWith('…')).toBe(true);
  });

  it('returns null for empty or non-string input', () => {
    expect(sanitizeBuildSummary('   \u0000 ')).toBeNull();
    expect(sanitizeBuildSummary(undefined)).toBeNull();
    expect(sanitizeBuildSummary({ text: 'x' })).toBeNull();
  });
});

describe('completedOutcomeReport', () => {
  it('returns the summary and de-duplicated changed files', () => {
    expect(completedOutcomeReport({
      summary: 'Added a dark mode toggle.',
      files: ['src/App.tsx', 'src/theme.css', 'src/App.tsx'],
    })).toEqual({
      summary: 'Added a dark mode toggle.',
      changedFiles: ['src/App.tsx', 'src/theme.css'],
    });
  });

  it('caps the changed files at 50 paths', () => {
    const files = Array.from({ length: 80 }, (_, i) => `src/file${i}.ts`);
    const report = completedOutcomeReport({ summary: null, files });
    expect(CHANGED_FILES_MAX).toBe(50);
    expect(report.changedFiles).toHaveLength(50);
    expect(report.changedFiles[0]).toBe('src/file0.ts');
    expect(report).not.toHaveProperty('summary');
  });

  it('omits both fields when there is nothing to report', () => {
    expect(completedOutcomeReport({ summary: '', files: [] })).toEqual({});
    expect(completedOutcomeReport({})).toEqual({});
  });

  it('drops non-string and blank paths', () => {
    expect(completedOutcomeReport({ files: ['a.ts', '', null, 7, 'b.ts'] })).toEqual({ changedFiles: ['a.ts', 'b.ts'] });
  });
});
