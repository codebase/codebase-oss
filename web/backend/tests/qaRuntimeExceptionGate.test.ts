/**
 * A JavaScript exception the app caught and logged is still a crash. The
 * vanilla scaffold's store wraps every subscriber in try/catch and writes
 * `console.error('Store subscriber failed', err)`, so a ReferenceError thrown
 * on every store update never reached `pageerror`, matched none of the
 * blocking console patterns, and QA shipped the app as "ok" with a
 * low-confidence note (session 9f12533a, project d3787fb5).
 */
import { describe, expect, it, vi } from 'vitest';

import {
  demoteInteractionPhaseFindings,
  isBlockingConsoleError,
  isRuntimeExceptionFinding,
  summarizeBrowserRuntimeFindings,
  // @ts-expect-error — plain JS module
} from '../agent/qa/gates.js';
// @ts-expect-error — plain JS module
import { smokePreviewInBrowser } from '../agent/previewSmokeTest.js';

const STORE_ERROR = "Store subscriber failed ReferenceError: Cannot access 'openCreator' before initialization\n    at render (http://127.0.0.1:9010/src/pages/home.js:48:5)";
const ROUTE_ERROR = 'Route load failed SyntaxError: Unexpected token \'}\' (at http://127.0.0.1:9010/src/pages/stats.js:12:1)';
const ROOT = 'http://127.0.0.1:9010/';

describe('runtime exceptions in console output', () => {
  it('names the exception classes that mean the app crashed', () => {
    expect(isRuntimeExceptionFinding(STORE_ERROR)).toBe(true);
    expect(isRuntimeExceptionFinding(ROUTE_ERROR)).toBe(true);
    expect(isRuntimeExceptionFinding('TypeError: Cannot read properties of undefined (reading "map")')).toBe(true);
    expect(isRuntimeExceptionFinding('RangeError: Maximum call stack size exceeded')).toBe(true);
  });

  it('leaves app-authored logging and aborted network requests advisory', () => {
    expect(isRuntimeExceptionFinding('Validation failed: name is required')).toBe(false);
    expect(isRuntimeExceptionFinding('TypeError: Failed to fetch')).toBe(false);
    expect(isRuntimeExceptionFinding('TypeError: NetworkError when attempting to fetch resource.')).toBe(false);
    expect(isRuntimeExceptionFinding('Warning: Each child in a list should have a unique "key" prop.')).toBe(false);
  });

  it('blocks on a caught-and-logged exception, not only on "Uncaught"', () => {
    expect(isBlockingConsoleError(STORE_ERROR)).toBe(true);
    expect(isBlockingConsoleError(ROUTE_ERROR)).toBe(true);
    expect(isBlockingConsoleError('Validation failed: name is required')).toBe(false);
  });

  it('fails the smoke with the exact error as repair evidence', () => {
    const result = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [STORE_ERROR, STORE_ERROR, ROUTE_ERROR],
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('browser-runtime-error');
    expect(result.evidence).toContain("Cannot access 'openCreator' before initialization");
    expect(result.evidence).toContain('Route load failed SyntaxError');
  });

  it('carries the blank-content finding beside a runtime error so delivery can tell a crash from a rendering page', () => {
    const blank = `blank content area at ${ROOT}: the page renders navigation chrome but no main content — the app root likely failed to mount`;
    const result = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [STORE_ERROR],
      contentErrors: [blank],
    });
    expect(result.reason).toBe('browser-runtime-error');
    expect(result.evidence).toContain('openCreator');
    expect(result.evidence.endsWith(`\n${blank}`)).toBe(true);
  });
});

describe('runtime exceptions during the interaction pass', () => {
  it('stay blocking while other probe fallout is still demoted', () => {
    const findings: any = {
      pageErrors: [],
      consoleErrors: [],
      interactionWarnings: [],
    };
    const marks = { pageErrors: 0, consoleErrors: 0 };
    // QA clicked "Add habit": the store updated and the subscriber threw.
    findings.consoleErrors.push(STORE_ERROR);
    findings.pageErrors.push("Uncaught TypeError: Cannot read properties of null (reading 'classList')");
    // QA submitted fixture garbage and the app reported it, as it should.
    findings.pageErrors.push('Uncaught Error: invalid demo submission');
    findings.consoleErrors.push('Validation failed: date is in the past');
    findings.consoleErrors.push('TypeError: Failed to fetch');

    demoteInteractionPhaseFindings(findings, marks);

    expect(findings.consoleErrors).toEqual([expect.stringContaining("Cannot access 'openCreator'")]);
    expect(findings.consoleErrors[0]).toContain('while interacting with the app');
    expect(findings.pageErrors).toEqual([expect.stringContaining("reading 'classList'")]);
    expect(findings.interactionWarnings).toEqual([
      'during synthetic interaction probe: Uncaught Error: invalid demo submission',
      'during synthetic interaction probe: Validation failed: date is in the past',
      'during synthetic interaction probe: TypeError: Failed to fetch',
    ]);
    const result = summarizeBrowserRuntimeFindings(findings);
    expect(result).toMatchObject({ ok: false, reason: 'browser-runtime-error' });
  });
});

/**
 * A fake Playwright page: the console listener the driver attaches receives
 * the store error on a chosen page load, exactly as the habit tracker logged it.
 */
function fakePage({ emitOnLoad }: { emitOnLoad: (loadIndex: number) => string[] }) {
  const listeners: Record<string, Array<(payload: any) => void>> = {};
  let loads = 0;
  const page = {
    on: vi.fn((event: string, handler: (payload: any) => void) => {
      (listeners[event] ||= []).push(handler);
    }),
    setViewportSize: vi.fn(async () => {}),
    goto: vi.fn(async () => {
      loads += 1;
      for (const text of emitOnLoad(loads)) {
        for (const handler of listeners.console || []) handler({ type: () => 'error', text: () => text });
      }
      return { ok: () => true, status: () => 200 };
    }),
    url: vi.fn(() => ROOT),
    waitForLoadState: vi.fn(async () => {}),
    waitForTimeout: vi.fn(async () => {}),
    waitForFunction: vi.fn(async () => {}),
    $$eval: vi.fn(async () => []),
    locator: vi.fn(() => ({ elementHandles: async () => [], count: async () => 0 })),
    evaluate: vi.fn(async (_fn: () => unknown, arg: unknown) => {
      if (arg && typeof arg === 'object' && 'stubPatterns' in (arg as object)) {
        return { title: 'Habits', text: 'Habit tracker with streaks', textLength: 28, failures: [] };
      }
      return [];
    }),
  };
  const impl = {
    chromium: {
      launch: vi.fn(async () => ({ newPage: vi.fn(async () => page), close: vi.fn(async () => {}) })),
    },
  };
  return { page, impl };
}

describe('browser smoke against a page that logs a caught exception', () => {
  it('fails the delivery smoke when the error fires on load', async () => {
    const { impl } = fakePage({ emitOnLoad: (load) => (load === 1 ? [STORE_ERROR] : []) });
    const result = await smokePreviewInBrowser({ url: ROOT, auditProfile: 'delivery', playwrightImpl: impl });
    expect(result).toMatchObject({ ok: false, reason: 'browser-runtime-error' });
    expect(result.evidence).toContain("Cannot access 'openCreator' before initialization");
  });

  it('fails the delivery smoke when the error fires only during the interaction pass', async () => {
    const { impl, page } = fakePage({ emitOnLoad: (load) => (load >= 2 ? [STORE_ERROR] : []) });
    const result = await smokePreviewInBrowser({ url: ROOT, auditProfile: 'delivery', playwrightImpl: impl });
    expect(page.goto.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(result).toMatchObject({ ok: false, reason: 'browser-runtime-error' });
    expect(result.evidence).toContain('while interacting with the app');
  });

  it('still passes a page whose only console output is its own validation message', async () => {
    const { impl } = fakePage({ emitOnLoad: () => ['Validation failed: name is required'] });
    const result = await smokePreviewInBrowser({ url: ROOT, auditProfile: 'delivery', playwrightImpl: impl });
    expect(result.ok).toBe(true);
    expect((result.warnings || []).map((w: any) => w.code)).toContain('browser-console-error');
  });
});
