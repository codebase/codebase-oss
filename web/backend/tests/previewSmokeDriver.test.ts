/**
 * Characterization: browser smoke driver orchestration against a mock page —
 * hash-route crawling, route failures, interaction-audit reload failures, and
 * the hung-close process kill. Pins behavior while the driver is restructured.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { smokePreviewInBrowser } from '../agent/previewSmokeTest.js';

const ROOT = 'http://127.0.0.1:9010/';

function okResponse() {
  return { ok: () => true, status: () => 200 };
}

function statusResponse(status: number) {
  return { ok: () => false, status: () => status };
}

function mockPage({
  hrefs = [] as string[],
  goto,
}: {
  hrefs?: string[];
  goto: (url: string) => unknown;
}) {
  return {
    on: vi.fn(),
    setViewportSize: vi.fn(async () => {}),
    goto: vi.fn(async (url: string) => goto(url)),
    url: vi.fn(() => ROOT),
    waitForLoadState: vi.fn(async () => {}),
    waitForTimeout: vi.fn(async () => {}),
    waitForFunction: vi.fn(async () => {}),
    $$eval: vi.fn(async () => hrefs),
    locator: vi.fn(() => ({
      elementHandles: async () => [],
      count: async () => 0,
    })),
    evaluate: vi.fn(async (fn: () => unknown, arg: unknown) => {
      if (String(fn).includes('hashchange')) return null;
      if (arg && typeof arg === 'object' && 'stubPatterns' in arg) {
        return { title: 'Healthy app', text: 'Healthy app content', textLength: 19, failures: [] };
      }
      return [];
    }),
  };
}

function playwrightFor(page: unknown, browserExtras: Record<string, unknown> = {}) {
  const close = vi.fn(async () => {});
  return {
    close,
    impl: {
      chromium: {
        launch: vi.fn(async () => ({
          newPage: vi.fn(async () => page),
          close,
          ...browserExtras,
        })),
      },
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('browser smoke driver orchestration', () => {
  it('audits hash routes in place and records failed document routes', async () => {
    const page = mockPage({
      hrefs: ['#pricing', '/about'],
      goto: (url) => (url === `${ROOT}about` ? statusResponse(404) : okResponse()),
    });
    const { impl } = playwrightFor(page);

    const result = await smokePreviewInBrowser({
      url: ROOT,
      auditProfile: 'delivery',
      playwrightImpl: impl,
    });

    expect(result).toEqual({
      ok: false,
      reason: 'browser-route-error',
      evidence: `404 document ${ROOT}about`,
    });
    expect(page.goto.mock.calls.map(([url]) => url)).toEqual([ROOT, `${ROOT}about`, ROOT]);
    expect(page.waitForFunction).toHaveBeenCalledTimes(1);
    expect(page.setViewportSize.mock.calls.at(-1)).toEqual([{ width: 1280, height: 500 }]);
  });

  it('records a failed root reload before the core interaction audit', async () => {
    let rootLoads = 0;
    const page = mockPage({
      goto: () => {
        rootLoads += 1;
        return rootLoads === 1 ? okResponse() : statusResponse(503);
      },
    });
    const { impl } = playwrightFor(page);

    const result = await smokePreviewInBrowser({
      url: ROOT,
      auditProfile: 'delivery',
      playwrightImpl: impl,
    });

    expect(result).toEqual({
      ok: false,
      reason: 'browser-route-error',
      evidence: `503 document ${ROOT} before core interaction audit`,
    });
  });

  it('records a missing root response before the supported interaction audit', async () => {
    let rootLoads = 0;
    const page = mockPage({
      goto: () => {
        rootLoads += 1;
        return rootLoads === 1 ? okResponse() : null;
      },
    });
    const { impl } = playwrightFor(page);

    const result = await smokePreviewInBrowser({
      url: ROOT,
      auditProfile: 'delivery',
      expectedCapabilities: ['game'],
      playwrightImpl: impl,
    });

    expect(result).toEqual({
      ok: false,
      reason: 'browser-route-error',
      evidence: `failed document ${ROOT} before interaction audit`,
    });
  });

  it('kills the Chromium process when close hangs past its deadline', async () => {
    vi.useFakeTimers();
    const kill = vi.fn();
    const page = mockPage({ goto: () => null });
    const { impl, close } = playwrightFor(page, {
      process: () => ({ kill }),
    });
    close.mockImplementation(() => new Promise(() => {}));

    const pending = smokePreviewInBrowser({ url: ROOT, playwrightImpl: impl });
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(pending).resolves.toEqual({
      ok: false,
      reason: 'browser-navigation-failed',
      evidence: 'No response returned from page.goto',
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledWith('SIGKILL');
  });

  it('kills a hung Chromium when the overall deadline closes it', async () => {
    vi.useFakeTimers();
    const kill = vi.fn();
    const page = mockPage({ goto: () => new Promise(() => {}) });
    const { impl, close } = playwrightFor(page, {
      process: () => ({ kill }),
    });
    close.mockImplementation(() => new Promise(() => {}));

    const pending = smokePreviewInBrowser({ url: ROOT, overallTimeoutMs: 1_000, playwrightImpl: impl });
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toMatchObject({ ok: false, reason: 'browser-smoke-timeout' });

    await vi.advanceTimersByTimeAsync(2_000);
    expect(close).toHaveBeenCalledTimes(1);
    expect(kill).toHaveBeenCalledWith('SIGKILL');
  });
});
