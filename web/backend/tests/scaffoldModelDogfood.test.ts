import { describe, expect, it } from 'vitest';
import path from 'path';

// @ts-expect-error JavaScript test support module
import {
  SCAFFOLD_DOGFOOD_CASES,
  buildMarkdownReport,
  createDogfoodHeaders,
  discoverScaffolds,
  isPreviewStartingHtml,
  isTransientHttpStatus,
  parseArgs,
  summarizeEvents,
} from '../scripts/scaffold-model-dogfood.mjs';

describe('scaffold model dogfood harness', () => {
  it('marks admin-key runs as QA so production quotas do not block dogfood', () => {
    expect(createDogfoodHeaders('test-key')).toEqual({
      'x-api-key': 'test-key',
      'x-codebase-qa': 'true',
    });
  });

  it('does not mistake the preview startup shell for a completed app', () => {
    expect(isPreviewStartingHtml('<title>Starting preview...</title>')).toBe(true);
    expect(isPreviewStartingHtml('<p>Spinning up your preview</p>')).toBe(true);
    expect(isPreviewStartingHtml('<title>Release Deck</title>')).toBe(false);
  });

  it('retries only temporary edge and availability responses', () => {
    expect([429, 502, 503, 504].every(isTransientHttpStatus)).toBe(true);
    expect([400, 401, 403, 404, 500].some(isTransientHttpStatus)).toBe(false);
  });

  it('has an intentional brief for every registered scaffold', async () => {
    const root = path.resolve(__dirname, '..', '..', 'scaffolding');
    const discovered = await discoverScaffolds(root);
    expect(Object.keys(SCAFFOLD_DOGFOOD_CASES).sort()).toEqual(discovered);
    for (const dogfood of Object.values(SCAFFOLD_DOGFOOD_CASES) as Array<{ name: string; prompt: string }>) {
      expect(dogfood.name.length).toBeGreaterThan(2);
      expect(dogfood.prompt.length).toBeGreaterThan(180);
    }
  });

  it('parses comma-list and equals-style command arguments', () => {
    expect(parseArgs(['--models=d4f,q27fp8', '--concurrency', '2', '--skip-browser'])).toEqual({
      models: 'd4f,q27fp8',
      concurrency: '2',
      'skip-browser': true,
    });
  });

  it('sums per-call usage across the complete agent run', () => {
    expect(summarizeEvents([
      { type: 'token-usage', inputTokens: 100, outputTokens: 20, cachedInputTokens: 1_000 },
      { type: 'tool-executing' },
      { type: 'token-usage', inputTokens: 250, outputTokens: 80, cachedInputTokens: 40 },
      { type: 'tool-executing' },
      { type: 'build-governor' },
      { type: 'completion', confidence: 96 },
      { type: 'done', reason: 'complete' },
    ])).toMatchObject({
      inputTokens: 350,
      outputTokens: 100,
      cachedInputTokens: 1_040,
      toolCalls: 2,
      governorInterventions: 1,
      confidence: 96,
      doneReason: 'complete',
    });
  });

  it('renders preview links and launch timings in the markdown report', () => {
    const report = buildMarkdownReport({
      startedAt: '2026-07-27T00:00:00.000Z',
      baseUrl: 'https://dev.codebase.design',
      models: ['d4f'],
      scaffolds: ['scaffold-react'],
      browser: true,
      results: [{
        scaffold: 'scaffold-react',
        model: 'd4f',
        pass: true,
        status: 'completed',
        elapsedMs: 120_000,
        modelStreamMs: 90_000,
        filesCreated: ['src/App.tsx'],
        eventSummary: { inputTokens: 10_000, outputTokens: 4_000 },
        browser: { ok: true },
        previewUrl: 'https://dev.codebase.design/preview/abc123/',
      }],
    });
    expect(report).toContain('1/1');
    expect(report).toContain('120s');
    expect(report).toContain('[open](https://dev.codebase.design/preview/abc123/)');
  });
});
