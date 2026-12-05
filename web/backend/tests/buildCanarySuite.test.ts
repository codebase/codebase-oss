import { describe, expect, it } from 'vitest';
// @ts-expect-error JS module imported into TS test
import {
  BUILD_CANARY_CASES,
  MATERIAL_DURATION_REGRESSION_PCT,
  createBuildCanaryCommand,
  selectBuildCanaryCases,
  summarizeBuildCanaryResults,
} from '../services/buildCanarySuite.js';

describe('build canary suite', () => {
  it('covers the launch scaffolds with representative prompts', () => {
    const scaffolds = BUILD_CANARY_CASES.map((canary) => canary.scaffold).sort();
    expect(scaffolds).toEqual([
      'scaffold-next',
      'scaffold-react',
      'scaffold-vanilla',
    ]);

    for (const canary of BUILD_CANARY_CASES) {
      expect(canary.id).toMatch(/^[a-z0-9-]+$/);
      expect(canary.prompt.length).toBeGreaterThan(40);
      expect(canary.expectedIntent.length).toBeGreaterThan(20);
      expect(canary.timeoutMin).toBeGreaterThanOrEqual(8);
    }
  });

  it('selects requested canary cases and rejects unknown cases', () => {
    expect(selectBuildCanaryCases({ only: 'react-dashboard,next-docs' }).map((canary) => canary.id)).toEqual([
      'react-dashboard',
      'next-docs',
    ]);
    expect(() => selectBuildCanaryCases({ only: 'react-dashboard,missing' })).toThrow(
      'Unknown build canary case(s): missing',
    );
  });

  it('creates a build-preview harness command that blocks on the same checks', () => {
    const [canary] = BUILD_CANARY_CASES;
    const command = createBuildCanaryCommand({
      caseDef: canary,
      scriptPath: '/repo/web/backend/scripts/test-build-preview-e2e.mjs',
      backend: 'http://127.0.0.1:3001',
      model: 'MiniMax-M2.7',
      user: 'release-gate',
      skipBrowserSmoke: true,
    });

    expect(command).toContain('/repo/web/backend/scripts/test-build-preview-e2e.mjs');
    expect(command).toContain('--scaffold');
    expect(command).toContain(canary.scaffold);
    expect(command).toContain('--expected-intent');
    expect(command).toContain('--model');
    expect(command).toContain('MiniMax-M2.7');
    expect(command).toContain('--skip-browser-smoke');
  });

  it('fails the gate for canary failures and material duration regressions', () => {
    const baseline = { 'react-dashboard': { elapsedSec: 100 } };
    const passing = summarizeBuildCanaryResults([
      { caseId: 'react-dashboard', ok: true, elapsedSec: 100 },
    ], baseline);
    expect(passing.ok).toBe(true);

    const failed = summarizeBuildCanaryResults([
      { caseId: 'react-dashboard', ok: false, exitCode: 1, elapsedSec: 10 },
    ], baseline);
    expect(failed.ok).toBe(false);
    expect(failed.failures[0].reason).toBe('exit 1');

    const regressed = summarizeBuildCanaryResults([
      { caseId: 'react-dashboard', ok: true, elapsedSec: 100 + MATERIAL_DURATION_REGRESSION_PCT + 1 },
    ], baseline);
    expect(regressed.ok).toBe(false);
    expect(regressed.failures[0].reason).toContain('duration regressed');
  });
});
