/**
 * Regression guardrail for B-9 (Q-3 burn-down).
 *
 * The cache-hydration effect in useSessionManager used a single boolean
 * ref to track "have we hydrated?". Switching sessions rapidly (A → B)
 * left the ref true, so B's cache was never read and the UI stayed on
 * A's restored snapshot.
 *
 * This spec asserts the source uses a per-session ref (hydratedSessionRef)
 * and that the effect's dep array no longer carries the eslint-disable
 * that silenced the stale-deps warning. A render-level test would need
 * Mantine + Convex + an IndexedDB mock; the full fix is exercised by
 * the integration test harness that wraps useSessionManager.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = readFileSync(
  join(__dirname, 'useSessionManager.ts'),
  'utf-8',
);

describe('useSessionManager hydration (B-9)', () => {
  it('declares hydratedSessionRef to track per-session hydration', () => {
    expect(SOURCE).to.match(/hydratedSessionRef\s*=\s*useRef/);
  });

  it('guards the hydrate effect against repeat calls for the same session id', () => {
    expect(SOURCE).to.match(/hydratedSessionRef\.current\s*===\s*currentSessionId/);
  });

  it('re-checks sessionIdRef after the async read to drop stale writes', () => {
    expect(SOURCE).to.match(/sessionIdRef\.current\s*!==\s*targetSessionId/);
  });

  it('removes the eslint-disable from the hydrate effect dep array', () => {
    // Find the hydrate effect and inspect its closing dep array.
    const idx = SOURCE.indexOf('hydratedSessionRef.current = targetSessionId');
    expect(idx).toBeGreaterThan(-1);
    const window = SOURCE.slice(idx, idx + 600);
    expect(window).not.to.match(/eslint-disable-line react-hooks\/exhaustive-deps/);
  });
});

describe('useSessionManager unload behavior', () => {
  it('warns only during active generation while completed sessions remain navigable', () => {
    const start = SOURCE.indexOf('// Flush the latest cache on unload.');
    const end = SOURCE.indexOf('// Hydrate from localStorage cache', start);
    const effect = SOURCE.slice(start, end);

    expect(start).toBeGreaterThan(-1);
    expect(effect).toContain('const shouldWarnOnUnload = isGenerating;');
    expect(effect).toContain('if (shouldWarnOnUnload)');
    expect(effect).toContain('if (messages.length > 0 || isGenerating)');
    expect(effect).toContain('[isGenerating, messages.length, sessionIdRef]');
    expect(effect).not.toContain('const hasUnsavedChanges = messages.length > 0;');
  });
});
