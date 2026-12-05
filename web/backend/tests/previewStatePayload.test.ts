import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { finalizePreviewStatePayload } from '../agent/previewStatePayload.js';

const NOW = 1_700_000_000_000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Canonical failure-reason set. The agent (`previewStatePayload.js`), the
// Convex schema (`schema.ts`), the mutation arg validator (`projects.ts`),
// and the canonical TS union (`previewStateLogic.ts`) must all stay in
// sync — divergence silently breaks `setPreviewState` writes for the
// missing reasons (regression class of commit a3bc6e9). Adding a new
// reason requires updating all four sources AND this fixture.
const CANONICAL_FAILURE_REASONS = [
  'missing-entry',
  'protected-file-modified',
  'dependency-install-failed',
  'build-error',
  'no-output',
  'invalid-config',
  'browser-runtime-error',
  'browser-resource-error',
  'browser-route-error',
  'browser-link-error',
  'browser-content-error',
  'browser-intent-mismatch',
  'browser-seo-error',
  'browser-structure-error',
  'browser-a11y-error',
  'browser-jsonld-error',
  'browser-contrast-error',
  'browser-layout-quality-error',
  'browser-smoke-failed',
  'browser-navigation-failed',
  'render-error',
  'empty-body',
  'unknown',
];

describe('finalizePreviewStatePayload', () => {
  it('maps a ok:true validation to status:ready with entry/baseDir', () => {
    const ps = finalizePreviewStatePayload({
      validation: { ok: true, entry: 'dist/index.html', baseDir: 'dist', proxyMode: false },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps).toEqual({
      status: 'ready',
      entry: 'dist/index.html',
      baseDir: 'dist',
      proxyMode: false,
      buildId: 'b1',
      validatedAt: NOW,
    });
  });

  it('includes proxyPort only when provided on the validation result', () => {
    const ps = finalizePreviewStatePayload({
      validation: { ok: true, entry: '', baseDir: '', proxyMode: true, proxyPort: 9101 },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps.proxyMode).toBe(true);
    expect(ps.proxyPort).toBe(9101);
  });

  it('omits proxyPort when falsy', () => {
    const ps = finalizePreviewStatePayload({
      validation: { ok: true, entry: 'dist/index.html', baseDir: 'dist', proxyMode: false },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect('proxyPort' in ps).toBe(false);
  });

  it('maps a failed validation to status:failed with truncated buildLog tail', () => {
    const longLog = 'head-part' + 'x'.repeat(10_000) + 'tail-marker';
    const ps = finalizePreviewStatePayload({
      validation: {
        ok: false,
        reason: 'build-error',
        hint: 'Build failed — see log.',
        buildLog: longLog,
      },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps.status).toBe('failed');
    expect(ps.error.reason).toBe('build-error');
    expect(ps.error.buildLog.length).toBe(4000);
    expect(ps.error.buildLog.endsWith('tail-marker')).toBe(true);
    expect(ps.error.buildLog.includes('head-part')).toBe(false);
  });

  it('forwards missing and protectedModified when present', () => {
    const ps = finalizePreviewStatePayload({
      validation: {
        ok: false,
        reason: 'protected-file-modified',
        hint: 'Restore files.',
        protectedModified: ['index.html', 'vite.config.ts'],
        missing: ['src/main.tsx'],
      },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps.error.missing).toEqual(['src/main.tsx']);
    expect(ps.error.protectedModified).toEqual(['index.html', 'vite.config.ts']);
  });

  it('defaults reason to unknown and hint to a safe string when validation is empty', () => {
    const ps = finalizePreviewStatePayload({
      validation: { ok: false },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps.error.reason).toBe('unknown');
    expect(typeof ps.error.hint).toBe('string');
  });

  it('normalizes operational failure reasons to the Convex previewState enum', () => {
    const ps = finalizePreviewStatePayload({
      validation: {
        ok: false,
        reason: 'qa-failed',
        hint: 'No dist/index.html found.',
      },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps.error.reason).toBe('unknown');
    expect(ps.error.hint).toBe('No dist/index.html found.');
  });

  it('preserves browser QA failure reasons for preview repair visibility', () => {
    const ps = finalizePreviewStatePayload({
      validation: {
        ok: false,
        reason: 'browser-contrast-error',
        hint: 'Text contrast failed.',
      },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps.error.reason).toBe('browser-contrast-error');
  });

  it('preserves browser maturity failure reasons for final QA visibility', () => {
    const ps = finalizePreviewStatePayload({
      validation: {
        ok: false,
        reason: 'browser-intent-mismatch',
        hint: 'Requested search experience, but no search control rendered.',
      },
      currentBuildId: 'b1',
      now: NOW,
    });
    expect(ps.error.reason).toBe('browser-intent-mismatch');
  });

  it('preserves browser semantic quality failure reasons for final QA visibility', () => {
    for (const reason of [
      'browser-seo-error',
      'browser-structure-error',
      'browser-a11y-error',
      'browser-jsonld-error',
      'browser-layout-quality-error',
    ]) {
      const ps = finalizePreviewStatePayload({
        validation: {
          ok: false,
          reason,
          hint: 'Semantic QA failed.',
        },
        currentBuildId: 'b1',
        now: NOW,
      });
      expect(ps.error.reason).toBe(reason);
    }
  });

  describe('failure-reason allowlist drift guard', () => {
    it('agent normalizer accepts every canonical reason without clamping to unknown', () => {
      for (const reason of CANONICAL_FAILURE_REASONS) {
        const ps = finalizePreviewStatePayload({
          validation: { ok: false, reason, hint: 'x' },
          currentBuildId: 'b1',
          now: NOW,
        });
        expect(ps.error.reason, `agent clamped "${reason}" to unknown`).toBe(reason);
      }
    });

    const convexSources: Array<[string, string]> = [
      ['convex/schema.ts', '../../convex/schema.ts'],
      ['convex/projects.ts (previewStateValidator + PreviewFailureReason)', '../../convex/projects.ts'],
      ['convex/previewStateLogic.ts', '../../convex/previewStateLogic.ts'],
    ];

    for (const [label, relPath] of convexSources) {
      it(`${label} declares every canonical reason`, () => {
        const src = readFileSync(path.resolve(__dirname, relPath), 'utf8');
        for (const reason of CANONICAL_FAILURE_REASONS) {
          expect(src.includes(`"${reason}"`), `${reason} missing from ${label}`).toBe(true);
        }
      });
    }
  });
});
