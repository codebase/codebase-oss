/**
 * Preview Smoke Test — pure helper tests.
 */
import { describe, it, expect, vi } from 'vitest';

// @ts-expect-error — plain JS module
import {
  collectContentErrors,
  collectResponsiveViewportErrors,
  exerciseDeliveryCoreInteraction,
  exerciseSupportedPreviewInteractions,
  collectHydrationErrors,
  browserAuditPlan,
  expectedCapabilitiesFromIntent,
  findRenderedErrorText,
  isLikelyCanvasEngineErrorFrame,
  isLikelyLeakedRenderedValue,
  isLikelyRenderedStubText,
  isActionableBrowserConsoleMessage,
  inspectFixedDialogActionReachability,
  isSameDocumentHashRoute,
  previewCapabilitiesFromSession,
  previewIntentFromSession,
  samePreviewOriginUrl,
  selectDivergentCalendarTimezone,
  smokePreview,
  smokePreviewInBrowser,
  ssrfAllowPortForPreviewUrl,
  summarizeBrowserRuntimeFindings,
  summarizePreviewIntentFindings,
  isDestroyedContextTransitionError,
  resolveSmokeTimeoutResult,
  isEngineCrashFinding,
  demoteInteractionPhaseFindings,
  waitForPreviewInteractionTransition,
} from '../agent/previewSmokeTest.js';

function fetchReturning(html: string, status = 200): typeof fetch {
  return vi.fn(async () => new Response(html, { status })) as unknown as typeof fetch;
}

const HEALTHY_HTML = `<!DOCTYPE html><html><head><title>App</title></head><body><div id="root"><h1>Welcome</h1><p>Hello world</p></div></body></html>`;

it('recognizes visibly stringified DOM nodes without rejecting ordinary copy', () => {
  expect(isLikelyLeakedRenderedValue('[object HTMLDivElement],[object HTMLSpanElement]')).toBe(true);
  expect(isLikelyLeakedRenderedValue('Status: [object Object]')).toBe(true);
  expect(isLikelyLeakedRenderedValue('null')).toBe(true);
  expect(isLikelyLeakedRenderedValue('Nullable values are supported')).toBe(false);
  expect(isLikelyLeakedRenderedValue('DOM elements render in this section')).toBe(false);
});

it('finds a leaked sentinel text node beside rendered child elements', async () => {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.setContent('<main><section><article>Repair ticket</article>null</section></main>');
    expect(await collectContentErrors(page, 'https://example.test/preview/project/')).toContain(
      'missing data rendered to users at https://example.test/preview/project/: "null"',
    );
  } finally {
    await browser.close();
  }
});

function expectWarning(result: any, code: string, evidence: string) {
  expect(result.ok).toBe(true);
  expect(result.warnings).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code,
        evidence: expect.stringContaining(evidence),
      }),
    ]),
  );
}

describe('smokePreview', () => {
  it('binds game interaction QA to the authoritative scaffold identity', () => {
    expect(previewCapabilitiesFromSession({ scaffoldId: 'scaffold-game' })).toEqual(['game']);
    expect(previewCapabilitiesFromSession({
      scaffoldId: 'scaffold-react',
      originalPrompt: 'a game studio marketing page',
    })).toBeUndefined();
  });

  it('distinguishes actual placeholder copy from normal work-in-progress prose', () => {
    expect(isLikelyRenderedStubText('Coming soon')).toBe(true);
    expect(isLikelyRenderedStubText('This page is under construction.')).toBe(true);
    expect(isLikelyRenderedStubText('Work in progress: check back shortly.')).toBe(true);
    expect(isLikelyRenderedStubText('Lorem ipsum dolor sit amet')).toBe(true);
    expect(isLikelyRenderedStubText(
      'Iterative design with regular check-ins. We share work in progress, not polished presentations, so you can steer every turn.',
    )).toBe(false);
    expect(isLikelyRenderedStubText('Our construction teams are coming soon to the venue.')).toBe(false);
  });

  it('promotes only actionable React list-key warnings to browser failures', () => {
    expect(isActionableBrowserConsoleMessage(
      'warning',
      'Warning: Encountered two children with the same key, `user-alice`.',
    )).toBe(true);
    expect(isActionableBrowserConsoleMessage(
      'warning',
      'Warning: Each child in a list should have a unique "key" prop.',
    )).toBe(true);
    expect(isActionableBrowserConsoleMessage('warning', 'A harmless library warning')).toBe(false);
    expect(isActionableBrowserConsoleMessage('error', 'uncaught failure')).toBe(true);
  });

  it('runs browser QA on a different calendar date from the backend', () => {
    expect(selectDivergentCalendarTimezone(
      Date.parse('2026-08-14T05:00:00Z'),
      'UTC',
    )).toBe('Pacific/Honolulu');
    expect(selectDivergentCalendarTimezone(
      Date.parse('2026-08-14T18:00:00Z'),
      'UTC',
    )).toBe('Pacific/Kiritimati');
    expect(selectDivergentCalendarTimezone(
      Date.parse('2026-08-14T18:00:00Z'),
      'Pacific/Kiritimati',
    )).toBe('Pacific/Honolulu');
  });

  it('applies the divergent calendar timezone in Chromium', async () => {
    const now = Date.now();
    const serverTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const serverDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: serverTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({
      timezoneId: selectDivergentCalendarTimezone(now, serverTimeZone),
    });
    try {
      const browserDate = await page.evaluate((timestamp) => (
        new Intl.DateTimeFormat('en-CA', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(timestamp)
      ), now);
      expect(browserDate).not.toBe(serverDate);
    } finally {
      await browser.close();
    }
  });

  it('hard-stops a browser audit that exceeds its overall deadline', async () => {
    const close = vi.fn(async () => {});
    const page = {
      on: vi.fn(),
      setViewportSize: vi.fn(async () => {}),
      goto: vi.fn(() => new Promise(() => {})),
    };
    const newPage = vi.fn(async () => page);
    const playwrightImpl = {
      chromium: {
        launch: vi.fn(async () => ({
          newPage,
          close,
        })),
      },
    };

    await expect(smokePreviewInBrowser({
      url: 'http://127.0.0.1:9010/',
      overallTimeoutMs: 20,
      playwrightImpl,
    })).resolves.toEqual({
      ok: false,
      reason: 'browser-smoke-timeout',
      evidence: 'Browser smoke exceeded its 20ms overall deadline.',
    });
    expect(newPage).toHaveBeenCalledWith({
      timezoneId: expect.stringMatching(/^Pacific\/(?:Honolulu|Kiritimati)$/),
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('closes Chromium and propagates build cancellation during browser QA', async () => {
    const controller = new AbortController();
    let rejectNavigation = (_error: Error) => {};
    const close = vi.fn(async () => {
      const error = new Error('browser closed');
      rejectNavigation(error);
    });
    const page = {
      on: vi.fn(),
      setViewportSize: vi.fn(async () => {}),
      goto: vi.fn(() => new Promise((_resolve, reject) => {
        rejectNavigation = reject;
      })),
    };
    const playwrightImpl = {
      chromium: {
        launch: vi.fn(async () => ({
          newPage: vi.fn(async () => page),
          close,
        })),
      },
    };
    const pending = smokePreviewInBrowser({
      url: 'http://127.0.0.1:9010/',
      overallTimeoutMs: 5_000,
      signal: controller.signal,
      playwrightImpl,
    });
    const abort = new Error('Build stopped during browser QA.');
    abort.name = 'AbortError';
    controller.abort(abort);

    await expect(pending).rejects.toBe(abort);
    expect(close).toHaveBeenCalled();
  });

  it('distinguishes a short framework error shell from error copy inside a real product UI', () => {
    expect(findRenderedErrorText({
      title: '500: Internal Server Error',
      text: 'Internal Server Error',
    })).toBe('500: Internal Server Error');
    expect(findRenderedErrorText({
      title: 'LumaDesk',
      text: `${'Working support inbox content. '.repeat(100)} Customer reported a 500 Internal Server Error.`,
    })).toBeNull();
    expect(findRenderedErrorText({
      title: 'Ohio Makers',
      text: "Error loading page Cannot access 'resultsCount' before initialization",
    })).toBe('Error loading page');
    expect(findRenderedErrorText({
      title: 'Support Inbox',
      text: `${'Healthy product content. '.repeat(100)} A customer wrote: Error loading page after refresh.`,
    })).toBeNull();
  });

  it('detects the near-solid pure-blue canvas used by caught game-engine crashes', () => {
    expect(isLikelyCanvasEngineErrorFrame({ pureBluePixels: 800, totalPixels: 1024 })).toBe(true);
    expect(isLikelyCanvasEngineErrorFrame({ pureBluePixels: 600, totalPixels: 1024 })).toBe(false);
    expect(isLikelyCanvasEngineErrorFrame({ pureBluePixels: 100, totalPixels: 100 })).toBe(false);
  });

  it('allows only the explicit loopback preview port through browser SSRF protection', () => {
    expect(ssrfAllowPortForPreviewUrl('http://127.0.0.1:9010/index.html')).toBe('9010');
    expect(ssrfAllowPortForPreviewUrl('http://localhost:4173/')).toBe('4173');
    expect(ssrfAllowPortForPreviewUrl('https://codebase.design/preview/abc')).toBeNull();
    expect(ssrfAllowPortForPreviewUrl('not a url')).toBeNull();
  });

  it('passes for a normal HTML response', async () => {
    const r = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(HEALTHY_HTML) });
    expect(r.ok).toBe(true);
  });

  it('catches Next.js prerender error markup', async () => {
    const html = HEALTHY_HTML.replace(
      '<h1>Welcome</h1>',
      'Error occurred prerendering page "/_not-found": TypeError: Invalid URL',
    );
    const r = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('render-error');
  });

  it('catches a 500 title page', async () => {
    const html = `<!DOCTYPE html><html><head><title>500: Internal Server Error</title></head><body>oops</body></html>`;
    const r = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('render-error');
  });

  it('flags an empty body (hydration crash signature)', async () => {
    const html = `<!DOCTYPE html><html><head></head><body></body></html>`;
    const r = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('empty-body');
  });

  it('flags a tiny response', async () => {
    const r = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning('<html><body>x</body></html>') });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('response-too-small');
  });

  it('flags 4xx (page is unreachable for the user)', async () => {
    const r = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(HEALTHY_HTML, 404) });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('HTTP 404');
  });

  it('reports network errors', async () => {
    const fetchFn = vi.fn(async () => { throw new Error('ECONNRESET'); }) as unknown as typeof fetch;
    const r = await smokePreview({ url: 'http://x/', fetchFn });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('ECONNRESET');
  });

  it('catches Module not found errors in body', async () => {
    const html = HEALTHY_HTML.replace('<h1>Welcome</h1>', `Module not found: Can't resolve '@/missing/module'`);
    const r = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('render-error');
  });

  it('fails browser smoke when the page throws JavaScript errors', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: ['$ is not defined'],
      consoleErrors: [],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-runtime-error');
    expect(r.evidence).toContain('$ is not defined');
  });

  it('keeps the actionable tail of React hydration diffs', () => {
    const diff = `${'React hydration preamble. '.repeat(20)}AppShell aria-current server=page client=undefined`;
    const r = summarizeBrowserRuntimeFindings({ pageErrors: [], consoleErrors: [diff] });

    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-runtime-error');
    expect(r.evidence).toContain('AppShell aria-current');
  });

  it('keeps hard responsive evidence with a runtime failure from the same browser pass', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: ['Invalid SVG polyline points value'],
      consoleErrors: [],
      layoutErrors: [
        'tablet clipped content at http://localhost:3001/preview/p/: main > section extends 78px past the right edge of a 768px viewport',
      ],
    });

    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-runtime-error');
    expect(r.evidence).toContain('Invalid SVG polyline');
    expect(r.evidence).toContain('tablet clipped content');
  });

  it('keeps route-level responsive evidence with an interaction failure from the same browser pass', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      interactionErrors: [
        'interactive control failed at http://localhost:3001/preview/p/: button "Create request" is outside the viewport',
      ],
      layoutErrors: [
        'mobile horizontal overflow at http://localhost:3001/preview/p/: document scrollWidth is 473px in a 375px viewport',
        'mobile clipped content at http://localhost:3001/preview/p/: section.status-card extends past the right edge',
      ],
    });

    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-interaction-error');
    expect(r.evidence).toContain('Create request');
    expect(r.evidence).toContain('mobile horizontal overflow');
    expect(r.evidence).toContain('mobile clipped content');
  });

  it('keeps content evidence with an interaction failure from the same browser pass', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      interactionErrors: [
        'Add ticket primary workflow created an item but it was not visible after reload',
      ],
      contentErrors: [
        'rendered object value at http://localhost:3001/preview/p/: [object HTMLElement],[object HTMLElement]',
      ],
      layoutErrors: [
        'mobile horizontal overflow at http://localhost:3001/preview/p/: document scrollWidth is 473px in a 375px viewport',
      ],
    });

    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-interaction-error');
    expect(r.evidence).toContain('not visible after reload');
    expect(r.evidence).toContain('[object HTMLElement]');
    expect(r.evidence).toContain('mobile horizontal overflow');
  });

  it('ignores known dev-tooling console noise in browser smoke', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [
        'Critical dependency: the request of a dependency is an expression',
        "WebSocket connection to 'ws://127.0.0.1:3001/_next/webpack-hmr' failed: Error during WebSocket handshake: Unexpected response code: 400",
      ],
    });
    expect(r.ok).toBe(true);
  });

  it('ignores vite HMR token-WebSocket failures from proxied previews', () => {
    // Repro: when a Vite project is served through the backend's
    // /preview/<id>/ HTTP proxy, vite's HMR client opens
    // ws://<page-origin>/?token=… which the backend WS handler rejects
    // with 400. The page itself renders fine — must not flip previewState.
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [
        "WebSocket connection to 'ws://127.0.0.1:3001/?token=hcNGl-yQr397' failed: Error during WebSocket handshake: Unexpected response code: 400",
        '[vite] failed to connect to websocket.',
      ],
    });
    expect(r.ok).toBe(true);
  });

  it('fails browser smoke on missing project assets with useful evidence', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: ['Failed to load resource: the server responded with a status of 404 (Not Found)'],
      resourceErrors: ['404 image http://localhost:3001/preview/p/assets/hero.webp'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-resource-error');
    expect(r.evidence).toContain('hero.webp');
  });

  it('keeps an unverified persistence probe diagnostic instead of rejecting a working preview', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      interactionWarnings: [
        'requested reload persistence, but no safe editable field, checkbox, state action, or inline create workflow could be verified',
      ],
    });

    expectWarning(r, 'browser-interaction-unverified', 'no safe editable field');
  });

  it('fails browser smoke when crawled internal pages return errors', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      routeErrors: ['404 document http://localhost:3001/preview/p/category/beauty'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-route-error');
    expect(r.evidence).toContain('/category/beauty');
  });

  it('surfaces placeholder or broken visible links as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      linkErrors: ['placeholder link "AI Analysis" uses href="#" at http://localhost:3001/preview/p/'],
    });
    expectWarning(r, 'browser-link-error', 'AI Analysis');
  });

  it('fails browser smoke on rendered stub/error content', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      contentErrors: ['stub content at http://localhost:3001/preview/p/: "Coming soon"'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-content-error');
    expect(r.evidence).toContain('Coming soon');
  });

  it('fails browser smoke when markup is visibly rendered as text', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      contentErrors: ['raw markup rendered as visible text at http://localhost:3001/preview/p/: "<svg viewBox=\\"0 0 24 24\\">"'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-content-error');
    expect(r.evidence).toContain('<svg');
  });

  it('fails browser smoke when missing data leaks into user-facing content', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      contentErrors: ['missing data rendered to users at http://localhost:3001/preview/p/: "View details for undefined"'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-content-error');
    expect(r.evidence).toContain('undefined');
  });

  it('surfaces missing requested purpose as a browser smoke warning', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      intentErrors: ['Requested search experience, but http://localhost:3001/preview/p/ has no visible search input, searchbox, or search form.'],
    });
    expectWarning(r, 'browser-intent-mismatch', 'search experience');
  });

  it('surfaces missing SEO basics as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      seoErrors: ['SEO meta description is missing or too short at http://localhost:3001/preview/p/'],
    });
    expectWarning(r, 'browser-seo-error', 'meta description');
  });

  it('surfaces invalid page structure rules as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      structureErrors: ['page structure has 2 visible H1 elements at http://localhost:3001/preview/p/; use exactly one.'],
    });
    expectWarning(r, 'browser-structure-error', 'H1');
  });

  it('surfaces missing accessible names or labels as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      a11yErrors: ['accessible name missing for interactive control at http://localhost:3001/preview/p/: button. Add visible text, aria-label, or aria-labelledby.'],
    });
    expectWarning(r, 'browser-a11y-error', 'accessible name');
  });

  it('surfaces missing JSON-LD structured data as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      jsonLdErrors: ['JSON-LD structured data is missing at http://localhost:3001/preview/p/; add a route-specific schema.org script with @context and @type.'],
    });
    expectWarning(r, 'browser-jsonld-error', 'JSON-LD');
  });

  it('surfaces visible text contrast below WCAG AA as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      resourceErrors: [],
      contrastErrors: ['p contrast 2.80:1 below WCAG AA 4.5:1 at http://localhost:3001/preview/p/ — "Muted copy"'],
    });
    expectWarning(r, 'browser-contrast-error', 'WCAG AA');
  });

  it('surfaces baseline layout rhythm issues as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      resourceErrors: [],
      contrastErrors: [],
      layoutErrors: ['undersized action target at http://localhost:3001/preview/p/video/v003: "Back to Home" is only 20px tall'],
    });
    expectWarning(r, 'browser-layout-quality-error', 'Back to Home');
  });

  it('surfaces asymmetric menu or tab row spacing as browser smoke warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      layoutErrors: ['asymmetric menu row spacing at http://localhost:3001/preview/p/: category pills has 0px above controls and 12px below'],
    });
    expectWarning(r, 'browser-layout-quality-error', 'menu row');
  });

  it('fails mobile clipped content before semantic polish warnings', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      seoErrors: ['SEO meta description is missing or too short at http://localhost:3001/preview/p/'],
      layoutErrors: ['mobile clipped content at http://localhost:3001/preview/p/: main > section.card extends 28px past the right edge of a 375px viewport'],
    });

    expect(r).toEqual({
      ok: false,
      reason: 'browser-layout-quality-error',
      evidence: expect.stringContaining('mobile clipped content'),
    });
  });

  it('fails mobile document horizontal overflow', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      layoutErrors: ['mobile horizontal overflow at http://localhost:3001/preview/p/: document scrollWidth is 420px in a 375px viewport'],
    });

    expect(r).toEqual({
      ok: false,
      reason: 'browser-layout-quality-error',
      evidence: expect.stringContaining('mobile horizontal overflow'),
    });
  });

  it('fails tablet document horizontal overflow independently of mobile coverage', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      layoutErrors: ['tablet horizontal overflow at http://localhost:3001/preview/p/: document scrollWidth is 771px in a 768px viewport'],
    });

    expect(r).toEqual({
      ok: false,
      reason: 'browser-layout-quality-error',
      evidence: expect.stringContaining('tablet horizontal overflow'),
    });
  });

  it('preserves route-level overflow summaries before clipped-child details', () => {
    const root = 'http://localhost:3001/preview/p/';
    const permits = 'http://localhost:3001/preview/p/#/permits';
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      layoutErrors: [
        `mobile horizontal overflow at ${root}: document scrollWidth is 418px in a 375px viewport`,
        ...Array.from({ length: 8 }, (_, index) => (
          `mobile clipped content at ${root}: main > section.card:nth-child(${index + 1}) extends past the right edge`
        )),
        `mobile horizontal overflow at ${permits}: document scrollWidth is 439px in a 375px viewport`,
        `mobile clipped content at ${permits}: main > section.permits-layout extends past the right edge`,
      ],
    });

    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-layout-quality-error');
    expect(r.evidence).toContain(`horizontal overflow at ${root}`);
    expect(r.evidence).toContain(`horizontal overflow at ${permits}`);
    expect(r.evidence.split('\n')).toHaveLength(8);
  });

  it('fails desktop controls clipped by a dense card header', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <style>html, body { margin: 0; }</style>
        <div style="width: 1280px; padding-left: 1200px; box-sizing: border-box">
          <input type="search" aria-label="Search activity" placeholder="Search activity" style="width: 176px" />
        </div>
      `);
      const errors = await collectResponsiveViewportErrors(
        page,
        'https://example.test/preview/project/',
        { width: 1280, height: 720 },
        'desktop',
      );
      expect(errors.join('\n')).toContain('desktop horizontal overflow');
      expect(errors.join('\n')).toContain('desktop clipped content');
      expect(errors.join('\n')).toContain('input');
    } finally {
      await browser.close();
    }
  });

  it('fails a partially visible tablet control even inside an intentional horizontal scroller', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <style>html, body { margin: 0; }</style>
        <div style="width: 768px; overflow-x: auto">
          <div style="width: 900px; padding-left: 700px; box-sizing: border-box">
            <button style="width: 120px">Resolve incident</button>
          </div>
        </div>
      `);
      const errors = await collectResponsiveViewportErrors(
        page,
        'https://example.test/preview/project/',
        { width: 768, height: 1024 },
        'tablet',
      );
      expect(errors).toEqual(expect.arrayContaining([
        expect.stringContaining('tablet clipped control'),
      ]));
      expect(errors.join('\n')).toContain('Resolve incident');
      expect(errors.join('\n')).not.toContain('tablet horizontal overflow');
    } finally {
      await browser.close();
    }
  });

  it('allows an SVG chart data mark inside a contained horizontal scroller', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <style>html, body { margin: 0; }</style>
        <div style="width: 768px; overflow-x: auto">
          <svg width="900" height="120">
            <g role="button" tabindex="0" transform="translate(780 10)">
              <rect width="60" height="80"></rect>
            </g>
          </svg>
        </div>
      `);
      const errors = await collectResponsiveViewportErrors(
        page,
        'https://example.test/preview/project/',
        { width: 768, height: 1024 },
        'tablet',
      );
      expect(errors.join('\n')).not.toContain('clipped control');
      expect(errors.join('\n')).not.toContain('horizontal overflow');
    } finally {
      await browser.close();
    }
  });

  it('reports runtime errors caused by exercising a visible search control', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <input type="search" aria-label="Search activity" />
        <script>
          document.querySelector('input').addEventListener('input', () => {
            ({ detail: undefined }).detail.toLowerCase();
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toContain('search-filter-results');
      expect(result.errors.join('\n')).toContain("Cannot read properties of undefined (reading 'toLowerCase')");
    } finally {
      await browser.close();
    }
  });

  it('dismisses an unrecognized primary modal before independently exercising search', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <button id="new-incident">New Incident</button>
          <input type="search" aria-label="Search incidents" />
          <p role="status">1 incident</p>
          <article id="incident">Payment gateway timeout</article>
        </main>
        <div class="modal-backdrop" hidden>
          <section class="modal">
            <h2>New Incident</h2>
            <form>
              <label>Title <input name="title" required /></label>
              <label>Password <input name="password" type="password" required /></label>
              <button type="button" id="cancel" aria-label="Close tool details">×</button>
              <button type="submit">Create Incident</button>
            </form>
          </section>
        </div>
        <script>
          const modal = document.querySelector('.modal-backdrop');
          document.querySelector('#new-incident').addEventListener('click', () => {
            modal.hidden = false;
          });
          document.querySelector('#cancel').addEventListener('click', () => {
            modal.hidden = true;
          });
          document.querySelector('input[type="search"]').addEventListener('input', (event) => {
            const hidden = Boolean(event.currentTarget.value);
            document.querySelector('#incident').hidden = hidden;
            document.querySelector('[role="status"]').textContent = hidden ? '0 incidents' : '1 incident';
          });
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.actions).toEqual([
        'primary-button:New Incident',
        'primary-surface-dismissed:Close tool details',
        'search-filter-results',
      ]);
      expect(result.errors).toEqual([]);
      expect(await page.locator('.modal-backdrop').isVisible()).toBe(false);
      expect(await page.locator('input[type="search"]').inputValue()).toBe('');
      expect(await page.getByRole('status').innerText()).toBe('1 incident');
    } finally {
      await browser.close();
    }
  });

  it('does not treat a destructive close action as a dialog dismiss control', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <button id="settings">Open Settings</button>
          <input type="search" aria-label="Search accounts" />
          <p role="status">1 account</p>
          <article id="account">Workshop Admin</article>
        </main>
        <section role="dialog" aria-label="Account settings" hidden>
          <button id="destructive">Close account</button>
        </section>
        <script>
          const dialog = document.querySelector('[role="dialog"]');
          document.querySelector('#settings').addEventListener('click', () => { dialog.hidden = false; });
          document.querySelector('input[type="search"]').addEventListener('input', (event) => {
            const hidden = Boolean(event.currentTarget.value);
            document.querySelector('#account').hidden = hidden;
            document.querySelector('[role="status"]').textContent = hidden ? '0 accounts' : '1 account';
          });
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.errors).toContain(
        'primary interaction left a visible secondary surface with no safe Cancel or Close control',
      );
      expect(await page.locator('[role="dialog"]').isVisible()).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it('dismisses an opened list dialog through its explicit close-list control', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <button id="groceries">Open grocery list</button>
          <input type="search" aria-label="Search recipes" />
          <p role="status">2 recipes</p>
          <article class="recipe">Chicken Tacos</article>
          <article class="recipe">Pasta Primavera</article>
        </main>
        <section role="dialog" aria-label="Grocery list" hidden>
          <label><input id="milk" type="checkbox" /> Milk</label>
          <button id="close" aria-label="Close grocery list">Close</button>
        </section>
        <script>
          const dialog = document.querySelector('[role="dialog"]');
          document.querySelector('#groceries').addEventListener('click', () => { dialog.hidden = false; });
          document.querySelector('#close').addEventListener('click', () => { dialog.hidden = true; });
          document.querySelector('input[type="search"]').addEventListener('input', (event) => {
            const searching = Boolean(event.currentTarget.value);
            document.querySelectorAll('.recipe').forEach((recipe, index) => {
              recipe.hidden = searching && index > 0;
            });
            document.querySelector('[role="status"]').textContent = searching ? '1 recipe' : '2 recipes';
          });
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.actions).toEqual([
        'primary-button:Open grocery list',
        'primary-surface-dismissed:Close grocery list',
        'search-filter-results',
      ]);
      expect(result.errors).toEqual([]);
      expect(await page.locator('[role="dialog"]').isVisible()).toBe(false);
      expect(await page.locator('#milk').isChecked()).toBe(false);
    } finally {
      await browser.close();
    }
  });

  it('safely dismisses a full-screen fixed form without dialog semantics before search', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <style>.fixed-overlay { position: fixed; inset: 0; }</style>
        <main>
          <button id="add">Add Book</button>
          <input type="search" aria-label="Search books" />
          <p role="status">1 book</p>
          <article id="book">Dune</article>
        </main>
        <div class="fixed-overlay" hidden>
          <div class="backdrop"></div>
          <section>
            <h2>Add New Book</h2>
            <form>
              <label>Title <input name="title" required /></label>
              <button type="button" id="cancel">Cancel</button>
              <button type="submit">Add Book</button>
            </form>
          </section>
        </div>
        <script>
          const overlay = document.querySelector('.fixed-overlay');
          document.querySelector('#add').addEventListener('click', () => { overlay.hidden = false; });
          document.querySelector('#cancel').addEventListener('click', () => { overlay.hidden = true; });
          document.querySelector('input[type="search"]').addEventListener('input', (event) => {
            const hidden = Boolean(event.currentTarget.value);
            document.querySelector('#book').hidden = hidden;
            document.querySelector('[role="status"]').textContent = hidden ? '0 books' : '1 book';
          });
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.actions).toEqual([
        'primary-button:Add Book',
        'primary-surface-dismissed:Cancel',
        'search-filter-results',
      ]);
      expect(result.errors).toEqual([]);
      expect(await page.locator('.fixed-overlay').isVisible()).toBe(false);
      expect(await page.locator('input[type="search"]').inputValue()).toBe('');
    } finally {
      await browser.close();
    }
  });

  it('does not dismiss an ordinary page form merely because it has Cancel', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <form><label>Title <input name="title" /></label><button type="button">Cancel</button></form>
          <input type="search" aria-label="Search books" />
          <p role="status">1 book</p>
          <article id="book">Dune</article>
        </main>
        <script>
          document.querySelector('input[type="search"]').addEventListener('input', (event) => {
            const hidden = Boolean(event.currentTarget.value);
            document.querySelector('#book').hidden = hidden;
            document.querySelector('[role="status"]').textContent = hidden ? '0 books' : '1 book';
          });
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.actions).toEqual(['search-filter-results']);
      expect(result.errors).toEqual([]);
      expect(await page.getByRole('button', { name: 'Cancel' }).isVisible()).toBe(true);
    } finally {
      await browser.close();
    }
  });

  it('fails a search control that accepts text without changing visible results', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <input type="search" aria-label="Search expenses" />
          <p>8 of 8 shown</p>
          <ul><li>Figma renewal</li><li>Office supplies</li></ul>
        </main>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toEqual(['search-filter-results']);
      expect(result.errors).toContain(
        'search interaction accepted text but did not change the visible results',
      );
      expect(await page.locator('input[type="search"]').inputValue()).toBe('');
    } finally {
      await browser.close();
    }
  });

  it('fails a vanilla search that replaces its focused input while typing', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main id="app"></main>
        <script>
          const equipment = ['MIG Welder', 'Air Compressor'];
          let query = '';
          const render = () => {
            const visible = equipment.filter((item) => item.toLowerCase().includes(query.toLowerCase()));
            document.querySelector('#app').innerHTML = [
              '<input type="search" aria-label="Search equipment" value="' + query + '">',
              '<p role="status">' + visible.length + ' of ' + equipment.length + ' equipment</p>',
              '<ul>' + visible.map((item) => '<li>' + item + '</li>').join('') + '</ul>',
            ].join('');
          };
          document.addEventListener('input', (event) => {
            if (event.target.type !== 'search') return;
            query = event.target.value;
            render();
          });
          render();
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.actions).toEqual(['search-filter-results']);
      expect(result.errors).toContain('search interaction did not retain the complete typed query');
      expect(await page.locator('input[type="search"]').inputValue()).toBe('');
      expect(await page.getByRole('status').innerText()).toBe('2 of 2 equipment');
    } finally {
      await browser.close();
    }
  });

  it('fails when clearing search does not restore the visible results', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <input type="search" aria-label="Search equipment">
          <p role="status">2 of 2 equipment</p>
          <p id="clock">tick 0</p>
          <article>MIG Welder</article>
          <article>Air Compressor</article>
        </main>
        <script>
          let tick = 0;
          document.querySelector('input').addEventListener('input', (event) => {
            document.querySelector('#clock').textContent = 'tick ' + (++tick);
            if (!event.currentTarget.value) return;
            document.querySelector('[role="status"]').textContent = '0 of 2 equipment';
            document.querySelectorAll('article').forEach((article) => { article.hidden = true; });
          });
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.errors).toContain(
        'search interaction cleared its input but did not restore visible results',
      );
    } finally {
      await browser.close();
    }
  });

  it('waits for staggered result cards to become visible after clearing search', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <input type="search" aria-label="Search shifts">
          <p role="status">4 of 4 shifts</p>
          <article>Stage Setup Crew</article>
          <article>VIP Entrance Security</article>
          <article>Ticket Scanning</article>
          <article>Bar Staff</article>
        </main>
        <script>
          const articles = Array.from(document.querySelectorAll('article'));
          document.querySelector('input').addEventListener('input', (event) => {
            const searching = Boolean(event.currentTarget.value);
            document.querySelector('[role="status"]').textContent = searching ? '0 of 4 shifts' : '4 of 4 shifts';
            articles.forEach((article) => { article.hidden = true; });
            if (!searching) {
              articles.forEach((article, index) => {
                setTimeout(() => { article.hidden = false; }, 180 + index * 140);
              });
            }
          });
        </script>
      `);

      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );

      expect(result.actions).toEqual(['search-filter-results']);
      expect(result.errors).toEqual([]);
      expect(await page.locator('article:visible').count()).toBe(4);
    } finally {
      await browser.close();
    }
  });

  it('rejects a server-rendered Next UI whose visible controls never hydrate', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button>Add Event</button></main>
        <script src="/_next/static/chunks/app.js"></script>
      `);
      expect(await collectHydrationErrors(page, 'https://example.test/preview/project/'))
        .toEqual([
          'Next client hydration is missing at https://example.test/preview/project/: visible controls rendered, but React attached no event handlers.',
        ]);
    } finally {
      await browser.close();
    }
  });

  it('accepts a hydrated Next control with React client ownership', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button>Add Event</button></main>
        <script src="/_next/static/chunks/app.js"></script>
        <script>Object.defineProperty(document.querySelector('button'), '__reactProps$qa', { value: {} })</script>
      `);
      expect(await collectHydrationErrors(page, 'https://example.test/preview/project/')).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  it('reports a failed same-preview request from a safe prefilled sign-in form', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.route('https://example.test/preview/project/api/auth/login', (route) => (
        route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"missing"}' })
      ));
      await page.setContent(`
        <base href="https://example.test/preview/project/" />
        <form>
          <input type="email" value="demo@example.com" />
          <input type="password" value="demo123" />
          <button type="submit">Sign in</button>
        </form>
        <script>
          document.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            fetch('api/auth/login', { method: 'POST' });
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toContain('form-submit:Sign in');
      expect(result.errors).toContain(
        'Sign in interaction request failed: POST 404 /preview/project/api/auth/login',
      );
    } finally {
      await browser.close();
    }
  });

  it('exercises a safe demo-member chooser and reports the resulting runtime crash', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <h1>Pick a member to sign in</h1>
          <button>Ava Chen owner</button>
        </main>
        <script>
          document.querySelector('button').addEventListener('click', () => {
            ({ projects: undefined }).projects.filter(Boolean);
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toContain('button:Ava Chen owner');
      expect(result.errors.join('\n')).toContain("Cannot read properties of undefined (reading 'filter')");
    } finally {
      await browser.close();
    }
  });

  it('exercises a safe primary application action outside a demo chooser', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <h1>Billing dashboard</h1>
          <button id="invite">Invite member</button>
          <output>untouched</output>
        </main>
        <script>
          document.querySelector('#invite').addEventListener('click', () => {
            document.querySelector('output').textContent = 'clicked';
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result).toEqual({ actions: ['primary-button:Invite member'], errors: [] });
      expect(await page.locator('output').textContent()).toBe('clicked');
    } finally {
      await browser.close();
    }
  });

  it('fails a visible primary action that produces no observable UI transition', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <h1>Design Review Queue</h1>
          <button>New review</button>
          <input type="search" aria-label="Search reviews" />
        </main>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toEqual([
        'primary-button:New review',
        'search-filter-results',
      ]);
      expect(result.errors).toContain(
        'New review primary interaction produced no observable UI transition',
      );
      expect(result.errors).toContain(
        'search interaction accepted text but did not change the visible results',
      );
      expect(await page.locator('input[type="search"]').inputValue()).toBe('');
    } finally {
      await browser.close();
    }
  });

  it('prefers the app workflow over a preceding navigation control', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <header><button aria-label="Open menu">Menu</button></header>
        <main><h1>Dispatch board</h1><button>Add job</button></main>
        <script>
          document.querySelector('main button').addEventListener('click', () => {
            document.body.insertAdjacentHTML('beforeend', '<div role="dialog">New job</div>');
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result).toEqual({ actions: ['primary-button:Add job'], errors: [] });
      expect(await page.locator('[role="dialog"]:visible').count()).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it('accepts a visible primary action only after it opens usable UI', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <h1>Dispatch board</h1>
          <button>Add job</button>
        </main>
        <script>
          document.querySelector('button').addEventListener('click', () => {
            document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><h2>New job</h2><input aria-label="Title" /></div>');
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result).toEqual({
        actions: ['primary-button:Add job'],
        errors: [],
      });
      expect(await page.locator('[role="dialog"]:visible').count()).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it('fails a fixed create dialog whose submit action is below the embedded preview viewport', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 500 } });
    try {
      await page.setContent(`
        <main><h1>Reading Log</h1><button id="new">Add Book</button></main>
        <script>
          document.querySelector('#new').addEventListener('click', () => {
            const overlay = document.createElement('div');
            overlay.style.cssText = 'position:fixed;inset:0;padding:16px;background:rgba(0,0,0,.2)';
            overlay.innerHTML = '<section role="dialog" aria-label="Add Book"><form style="height:720px;background:white;padding:24px"><label>Title<input name="title" required></label><label>Author<input name="author" required></label><button type="submit" style="position:absolute;top:650px">Add Book</button></form></section>';
            document.body.append(overlay);
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toEqual(['primary-button:Add Book']);
      expect(result.errors).toContainEqual(expect.stringContaining(
        'primary dialog action "Add Book"',
      ));
      expect(result.errors).toContainEqual(expect.stringContaining(
        'below the 500px preview viewport without a contained vertical scroller',
      ));
    } finally {
      await browser.close();
    }
  });

  it('accepts a tall fixed create dialog when its panel is a contained vertical scroller', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 500 } });
    try {
      await page.setContent(`
        <section role="dialog" aria-label="Add Book" style="position:fixed;inset:16px;overflow-y:auto;background:white">
          <form style="min-height:700px;padding:24px">
            <label>Title<input name="title" required></label>
            <label>Author<input name="author" required></label>
            <button type="submit" style="margin-top:600px">Add Book</button>
          </form>
        </section>
      `);
      const submit = await page.locator('button[type="submit"]').elementHandle();
      expect(submit).not.toBeNull();
      expect(await inspectFixedDialogActionReachability({
        dialog: page.locator('[role="dialog"]'),
        submit,
      })).toBeNull();
    } finally {
      await browser.close();
    }
  });

  it('fails a create dialog whose FormData inputs have ids but no names', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><h1>Design Review Queue</h1><button id="new">New review</button><ul id="items"></ul></main>
        <script>
          document.querySelector('#new').addEventListener('click', () => {
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.innerHTML = '<form><label for="title">Title</label><input id="title" required><label for="assignee">Assignee</label><input id="assignee" required><button type="submit">Add to queue</button></form>';
            document.body.append(dialog);
            dialog.querySelector('form').addEventListener('submit', (event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const title = String(data.get('title') || '').trim();
              const assignee = String(data.get('assignee') || '').trim();
              if (!title || !assignee) return;
              document.querySelector('#items').insertAdjacentHTML('beforeend', '<li>' + title + '</li>');
              dialog.remove();
            });
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toEqual([
        'primary-button:New review',
        'primary-form-submit:Add to queue',
      ]);
      expect(result.errors).toContain(
        'New review primary form submission did not close the dialog and create a visible item',
      );
      expect(await page.locator('[role="dialog"]:visible').count()).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it('reports synthetic create workflow failures as diagnostics in preview smoke mode', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><h1>Design Review Queue</h1><button id="new">New review</button><ul id="items"></ul></main>
        <script>
          document.querySelector('#new').addEventListener('click', () => {
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.innerHTML = '<form><label for="title">Title</label><input id="title" required><label for="assignee">Assignee</label><input id="assignee" required><button type="submit">Add to queue</button></form>';
            document.body.append(dialog);
            dialog.querySelector('form').addEventListener('submit', (event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const title = String(data.get('title') || '').trim();
              const assignee = String(data.get('assignee') || '').trim();
              if (!title || !assignee) return;
              document.querySelector('#items').insertAdjacentHTML('beforeend', '<li>' + title + '</li>');
              dialog.remove();
            });
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { strictBusinessWorkflows: false },
      );
      expect(result.errors).toEqual([]);
      expect(result.warnings).toContain(
        'diagnostic workflow: New review primary form submission did not close the dialog and create a visible item',
      );
      expect(await page.locator('[role="dialog"]:visible').count()).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it('fails a create dialog that stores addEventListener return values as cleanup', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button id="new">New review</button><ul id="items"></ul></main>
        <script>
          document.querySelector('#new').addEventListener('click', () => {
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.innerHTML = '<form><label for="title">Title</label><input id="title" name="title" required><button type="submit">Add to queue</button></form>';
            document.body.append(dialog);
            const cleanup = [document.addEventListener('keydown', () => {})];
            dialog.querySelector('form').addEventListener('submit', (event) => {
              event.preventDefault();
              const title = String(new FormData(event.currentTarget).get('title') || '').trim();
              document.querySelector('#items').insertAdjacentHTML('beforeend', '<li>' + title + '</li>');
              cleanup();
              dialog.remove();
            });
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toEqual([
        'primary-button:New review',
        'primary-form-submit:Add to queue',
      ]);
      expect(result.errors.join('\n')).toContain('cleanup is not a function');
      expect(result.errors).toContain(
        'New review primary form submission did not close the dialog and create a visible item',
      );
      expect(await page.locator('#items').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('uses a safe class-based modal workflow to satisfy requested reload persistence', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><h1>Design Review Queue</h1><button id="new">New review</button><ul id="items"></ul></main>
      <script>
        const key = 'qa-reviews';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#items').innerHTML = load().map((item) => '<li>' + item.title + '</li>').join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.className = 'modal';
          dialog.innerHTML = '<form><label for="title">Title</label><input id="title" name="title" required><label for="assignee">Assignee</label><input id="assignee" name="assignee" required><label for="project">Project</label><input id="project" name="project"><label for="payment-method">Payment Method</label><select id="payment-method" name="paymentMethod"><option>Cash</option><option>Card</option><option>Bank Transfer</option></select><label for="notes">Notes</label><textarea id="notes" name="notes"></textarea><button type="submit">Add to queue</button></form>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const title = String(data.get('title') || '').trim();
            const assignee = String(data.get('assignee') || '').trim();
            if (!title || !assignee) return;
            localStorage.setItem(key, JSON.stringify([...load(), { title, assignee }]));
            dialog.remove();
            render();
          });
        });
        setTimeout(render, 500);
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true, capturePersistedMarker: true },
      );
      expect(result).toEqual({
        actions: [
          'primary-button:New review',
          'primary-form-submit:Add to queue',
          'primary-reload-persisted',
        ],
        errors: [],
        persistedMarker: expect.stringMatching(/^Codebase QA /),
      });
      expect(await page.locator('#items').innerText()).toContain('Codebase QA');
      expect(await page.locator('.modal:visible').count()).toBe(0);
    } finally {
      await browser.close();
    }
  });

  it('finds a created item through safe app navigation before and after reload', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <nav><button id="overview">Overview</button><button id="inventory">Inventory</button></nav>
      <main><button id="new">New kit</button><section id="content"></section></main>
      <script>
        const key = 'qa-kits';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const showOverview = () => { document.querySelector('#content').textContent = 'Overview'; };
        const showInventory = () => {
          document.querySelector('#content').innerHTML = '<ul>'
            + load().map((item) => '<li>' + item.name + '</li>').join('')
            + '</ul>';
        };
        document.querySelector('#overview').addEventListener('click', showOverview);
        document.querySelector('#inventory').addEventListener('click', showInventory);
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.innerHTML = '<form><label>Name<input name="name" required></label><button type="submit">Create kit</button></form>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get('name') || '').trim();
            if (!name) return;
            localStorage.setItem(key, JSON.stringify([...load(), { name }]));
            dialog.remove();
            showOverview();
          });
        });
        showOverview();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [
          'primary-button:New kit',
          'primary-form-submit:Create kit',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#inventory').getAttribute('aria-selected')).not.toBe('true');
      expect(await page.locator('#content').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('uses a visible role field instead of an event select as the create marker', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><h1>Shiftline</h1><button id="new">Add Shift</button><ul id="items"></ul></main>
      <script>
        const key = 'qa-shifts';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#items').innerHTML = load()
            .map((item) => '<li><strong>' + item.role + '</strong> ' + item.location + '</li>')
            .join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.setAttribute('aria-label', 'Add New Shift');
          dialog.innerHTML = '<form>'
            + '<label for="shift-event">Event *</label>'
            + '<select id="shift-event" required><option>Summer Music Festival</option><option>Tech Innovation Summit</option></select>'
            + '<label for="shift-date">Date *</label><input id="shift-date" type="text" placeholder="e.g. Jul 20" required>'
            + '<label for="shift-time">Time *</label><input id="shift-time" type="text" placeholder="e.g. 09:00-17:00" required>'
            + '<label for="shift-role">Role *</label><input id="shift-role" type="text" placeholder="e.g. Security Guard" required>'
            + '<label for="shift-location">Location *</label><input id="shift-location" type="text" placeholder="e.g. Main Stage" required>'
            + '<label for="shift-headcount">Required Staff *</label><input id="shift-headcount" type="number" min="1" max="50" value="1" required>'
            + '<button type="button" id="cancel">Cancel</button><button type="submit">Add Shift</button>'
            + '</form>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const role = dialog.querySelector('#shift-role').value.trim();
            const location = dialog.querySelector('#shift-location').value.trim();
            if (!role || !location) return;
            localStorage.setItem(key, JSON.stringify([...load(), { role, location }]));
            dialog.remove();
            render();
          });
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/shifts/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/shifts/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/shifts/',
      );
      expect(result).toEqual({
        actions: [
          'primary-button:Add Shift',
          'primary-form-submit:Add Shift',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#items').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('submits an ordered time range instead of an invalid equal start and end time', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><h1>Shiftboard</h1><button id="new">New shift</button><ul id="items"></ul></main>
      <script>
        const key = 'qa-shifts';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#items').innerHTML = load()
            .map((item) => '<li>' + item.title + ' ' + item.start + '-' + item.end + '</li>')
            .join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.setAttribute('aria-label', 'New shift');
          dialog.innerHTML = '<form><label for="title">Title</label><input id="title" name="title" required><label for="date">Date</label><input id="date" name="date" type="date" required><label for="start">Start</label><input id="start" name="start" type="time" required><label for="end">End</label><input id="end" name="end" type="time" required><label for="capacity">Capacity</label><input id="capacity" name="capacity" type="number" min="1" required><button type="submit">Create shift</button></form>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const title = String(data.get('title') || '').trim();
            const start = String(data.get('start') || '');
            const end = String(data.get('end') || '');
            if (!title || end <= start) return;
            localStorage.setItem(key, JSON.stringify([...load(), { title, start, end }]));
            dialog.remove();
            render();
          });
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [
          'primary-button:New shift',
          'primary-form-submit:Create shift',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#items').innerText()).toMatch(/Codebase QA .*09:00-12:00/);
    } finally {
      await browser.close();
    }
  });

  it('preserves a prefilled due date so a newly created sorted item stays visible', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main>
        <h1>Service dashboard</h1>
        <button id="new">+ New job</button>
        <ul id="upcoming"></ul>
      </main>
      <script>
        const key = 'qa-service-jobs';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#upcoming').innerHTML = load()
            .filter((job) => job.due === '2026-08-18')
            .map((job) => '<li>' + job.title + '</li>')
            .join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.setAttribute('aria-label', 'New service job');
          dialog.innerHTML = '<form><label for="title">Work order</label><input id="title" name="title" required><label for="due">Due date</label><input id="due" name="due" type="date" value="2026-08-18" required><button type="submit">Add to queue</button></form>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            localStorage.setItem(key, JSON.stringify([
              ...load(),
              {
                title: String(data.get('title') || ''),
                due: String(data.get('due') || ''),
              },
            ]));
            dialog.remove();
            render();
          });
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result).toEqual({
        actions: [
          'primary-button:+ New job',
          'primary-form-submit:Add to queue',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#upcoming').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('uses a safe labeled create region opened by the primary action', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><h1>Meal Planner</h1><button id="new">Add Meal</button><ul id="meals"></ul></main>
      <script>
        const key = 'qa-meals';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#meals').innerHTML = load().map((item) => '<li>' + item.title + '</li>').join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const region = document.createElement('section');
          region.setAttribute('role', 'region');
          region.setAttribute('aria-label', 'Add a new meal');
          region.innerHTML = '<form><label for="meal-title">Meal title</label><input id="meal-title" name="title" required><label for="ingredient">Ingredient</label><input id="ingredient" name="ingredient" required><button type="submit">Add Meal</button><button type="button" id="cancel">Cancel</button></form>';
          document.body.append(region);
          region.querySelector('#cancel').addEventListener('click', () => region.remove());
          region.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const title = String(data.get('title') || '').trim();
            const ingredient = String(data.get('ingredient') || '').trim();
            if (!title || !ingredient) return;
            localStorage.setItem(key, JSON.stringify([...load(), { title, ingredient }]));
            region.remove();
            render();
          });
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [
          'primary-button:Add Meal',
          'primary-form-submit:Add Meal',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#meals').innerText()).toContain('Codebase QA');
      expect(await page.locator('[role="region"][aria-label="Add a new meal"]:visible').count()).toBe(0);
    } finally {
      await browser.close();
    }
  });

  it('uses a safe inline create form to prove requested reload persistence', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main>
        <h1>Decision Log</h1>
        <form id="decision-form">
          <label for="title">Title</label><input id="title" name="title" required>
          <label for="owner">Owner</label><input id="owner" name="owner" required>
          <label for="review-date">Review Date</label><input id="review-date" name="reviewDate" type="date" required>
          <label for="rationale">Rationale</label><textarea id="rationale" name="rationale" required></textarea>
          <label for="status">Status</label><select id="status" name="status"><option>Pending</option><option>Decided</option></select>
          <input type="submit" value="Add Decision">
        </form>
        <ul id="decisions"></ul>
      </main>
      <script>
        const key = 'qa-decisions';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#decisions').innerHTML = load().map((item) => '<li>' + item.title + '</li>').join('');
        };
        document.querySelector('#decision-form').addEventListener('submit', (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const next = [...load(), { title: String(data.get('title') || ''), owner: String(data.get('owner') || '') }];
          localStorage.setItem(key, JSON.stringify(next));
          event.currentTarget.reset();
          render();
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [
          'reload-persistence:inline-create:Add Decision',
          'reload-persistence:inline-create-preserved',
        ],
        errors: [],
      });
      expect(await page.locator('#decisions').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('fails closed when a safe inline create form does not persist its new item', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main>
        <form id="task-form">
          <label for="title">Title</label><input id="title" name="title" required>
          <label for="owner">Owner</label><input id="owner" name="owner" required>
          <button type="submit">Add Task</button>
        </form>
        <ul id="tasks"></ul>
      </main>
      <script>
        const tasks = [];
        const render = () => {
          document.querySelector('#tasks').innerHTML = tasks.map((item) => '<li>' + item + '</li>').join('');
        };
        document.querySelector('#task-form').addEventListener('submit', (event) => {
          event.preventDefault();
          tasks.push(String(new FormData(event.currentTarget).get('title') || ''));
          event.currentTarget.reset();
          render();
        });
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result.actions).toEqual(['reload-persistence:inline-create:Add Task']);
      expect(result.errors).toEqual([
        'Add Task inline create workflow lost its visible item after reload',
      ]);
    } finally {
      await browser.close();
    }
  });

  it('does not exercise an unsafe inline create form for persistence', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main>
        <form>
          <label for="title">Title</label><input id="title" name="title" required>
          <label for="email">Invite email</label><input id="email" name="email" type="email" required>
          <button type="submit">Add Member</button>
        </form>
      </main>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result.actions).toEqual([]);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([
        'requested reload persistence, but no safe editable field, checkbox, state action, or inline create workflow could be verified',
      ]);
    } finally {
      await browser.close();
    }
  });

  it('proves requested reload persistence through a safe button-driven state change', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main id="app"></main>
      <script>
        const load = () => localStorage.getItem('qa-job-status') || 'stopped';
        const render = () => {
          const status = load();
          document.querySelector('#app').innerHTML = status === 'stopped'
            ? '<h1>Job runner</h1><p>Status: Stopped</p><p>Rendered ' + crypto.randomUUID() + '</p><button id="restart">Restart</button>'
            : '<h1>Job runner</h1><p>Status: Running</p><p>Rendered ' + crypto.randomUUID() + '</p><button disabled>Running</button>';
        };
        document.addEventListener('click', (event) => {
          if (event.target.id !== 'restart') return;
          localStorage.setItem('qa-job-status', 'running');
          render();
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [
          'reload-persistence:state-action:Restart',
          'reload-persistence:state-action-preserved',
        ],
        errors: [],
      });
      expect(await page.getByText('Status: Running').count()).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it('rejects a button-driven state change that disappears after reload', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main id="app"></main>
      <script>
        let status = 'stopped';
        const render = () => {
          document.querySelector('#app').innerHTML = status === 'stopped'
            ? '<h1>Job runner</h1><p>Status: Stopped</p><button id="restart">Restart</button>'
            : '<h1>Job runner</h1><p>Status: Running</p><button disabled>Running</button>';
        };
        document.addEventListener('click', (event) => {
          if (event.target.id !== 'restart') return;
          status = 'running';
          render();
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
        { verifyReloadPersistence: true },
      );
      expect(result.actions).toEqual(['reload-persistence:state-action:Restart']);
      expect(result.errors).toContain('Restart visible state was lost after reload');
    } finally {
      await browser.close();
    }
  });

  it('submits a safe form-less dialog and proves the visible item survives reload', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><h1>Stockroom Pulse</h1><button id="new">Add item</button><ul id="items"></ul></main>
      <script>
        const key = 'qa-stockroom-items';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#items').innerHTML = load().map((item) => '<li>' + item.name + '</li>').join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.setAttribute('aria-label', 'Add inventory item');
          dialog.innerHTML = '<label>Item name<input required></label><label>SKU<input required></label><label>Quantity<input type="number" required></label><button>Cancel</button><button id="save">ADD_ITEM</button>';
          document.body.append(dialog);
          dialog.querySelector('#save').addEventListener('click', () => {
            const [nameInput, skuInput, quantityInput] = dialog.querySelectorAll('input');
            const name = nameInput.value.trim();
            const sku = skuInput.value.trim();
            const quantity = Number(quantityInput.value);
            if (!name || !sku || !Number.isFinite(quantity)) return;
            localStorage.setItem(key, JSON.stringify([...load(), { name, sku, quantity }]));
            dialog.remove();
            render();
          });
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/stockroom/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/stockroom/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/stockroom/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [
          'primary-button:Add item',
          'primary-form-submit:ADD_ITEM',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#items').innerText()).toContain('Codebase QA');
      expect(await page.locator('[role="dialog"]:visible').count()).toBe(0);
    } finally {
      await browser.close();
    }
  });

  it('fails requested notes persistence when the latest typing saves only on blur', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><label for="notes">Shipment notes</label><textarea id="notes" name="notes"></textarea></main>
      <script>
        const notes = document.querySelector('#notes');
        notes.value = localStorage.getItem('qa-notes') || '';
        notes.addEventListener('change', () => localStorage.setItem('qa-notes', notes.value));
      </script>
    `;
    try {
      await page.route('https://example.test/preview/notes/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/notes/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/notes/',
        { verifyReloadPersistence: true, verifyEditableDraftPersistence: true },
      );
      expect(result.actions).toEqual(['reload-persistence:editable-field']);
      expect(result.errors).toEqual([
        'requested persisted field lost the latest visible value after a direct reload',
      ]);
    } finally {
      await browser.close();
    }
  });

  it('does not reinterpret generic record persistence as unsaved notes autosave', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = '<main><label for="notes">Add a note</label><textarea id="notes" name="notes"></textarea></main>';
    try {
      await page.route('https://example.test/preview/tickets/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/tickets/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/tickets/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [],
        errors: [],
        warnings: ['requested reload persistence, but no safe editable field, checkbox, state action, or inline create workflow could be verified'],
      });
      expect(await page.locator('#notes').inputValue()).toBe('');
    } finally {
      await browser.close();
    }
  });

  it('accepts requested notes persistence that saves input before a direct reload', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><label for="notes">Shipment notes</label><textarea id="notes" name="notes"></textarea></main>
      <script>
        const notes = document.querySelector('#notes');
        notes.value = localStorage.getItem('qa-notes') || '';
        let timer;
        notes.addEventListener('input', () => {
          clearTimeout(timer);
          timer = setTimeout(() => localStorage.setItem('qa-notes', notes.value), 100);
        });
      </script>
    `;
    try {
      await page.route('https://example.test/preview/notes/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/notes/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/notes/',
        { verifyReloadPersistence: true, verifyEditableDraftPersistence: true },
      );
      expect(result).toEqual({
        actions: ['reload-persistence:editable-field'],
        errors: [],
      });
    } finally {
      await browser.close();
    }
  });

  it('accepts requested persisted checkbox state after reload', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><label><input id="calibration" type="checkbox"> Complete calibration</label></main>
      <script>
        const checkbox = document.querySelector('#calibration');
        checkbox.checked = localStorage.getItem('qa-calibration') === 'true';
        checkbox.addEventListener('change', () => localStorage.setItem('qa-calibration', String(checkbox.checked)));
      </script>
    `;
    try {
      await page.route('https://example.test/preview/checklist/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/checklist/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/checklist/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: ['reload-persistence:checkbox'],
        errors: [],
      });
    } finally {
      await browser.close();
    }
  });

  it('submits a safe external button associated to the dialog form', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><button id="new">New ticket</button><ul id="items"></ul></main>
      <script>
        const key = 'qa-tickets';
        const load = () => JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#items').innerHTML = load().map((item) => '<li>' + item.title + '</li>').join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.innerHTML = '<form id="ticket-form"><label>Title<input name="title" required></label><label>Owner<input name="owner"></label></form><button type="submit" form="ticket-form">Create ticket</button>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const title = String(new FormData(event.currentTarget).get('title') || '').trim();
            localStorage.setItem(key, JSON.stringify([...load(), { title }]));
            dialog.remove();
            render();
          });
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/tickets/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/tickets/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/tickets/',
      );
      expect(result).toEqual({
        actions: [
          'primary-button:New ticket',
          'primary-form-submit:Create ticket',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#items').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('lets a visible React-style create commit persist before reloading', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><button id="new">New request</button><ul id="items"></ul></main>
      <script>
        const key = 'qa-delayed-requests';
        let requests = JSON.parse(localStorage.getItem(key) || '[]');
        const render = () => {
          document.querySelector('#items').innerHTML = requests
            .map((item) => '<li>' + item.title + '</li>')
            .join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.innerHTML = '<form><label>Title<input name="title" required></label><button type="submit">Create request</button></form>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            requests.push({ title: String(new FormData(event.currentTarget).get('title')) });
            dialog.remove();
            render();
            setTimeout(() => localStorage.setItem(key, JSON.stringify(requests)), 150);
          });
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/requests/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/requests/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/requests/',
      );
      expect(result).toEqual({
        actions: [
          'primary-button:New request',
          'primary-form-submit:Create request',
          'primary-reload-persisted',
        ],
        errors: [],
      });
      expect(await page.locator('#items').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('follows one safe Next create route and catches a record lost after navigation and reload', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.route('https://example.test/preview/fixtrack/**', (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname.endsWith('/requests/new')) {
          return route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: `
              <main>
                <form id="request-form">
                  <label>Issue<input name="issue" required></label>
                  <button type="submit">Create Request</button>
                </form>
              </main>
              <script>
                document.querySelector('#request-form').addEventListener('submit', (event) => {
                  event.preventDefault();
                  const issue = String(new FormData(event.currentTarget).get('issue') || '');
                  const item = document.createElement('p');
                  item.textContent = issue;
                  document.body.replaceChildren(item);
                  history.pushState({}, '', '/preview/fixtrack/requests');
                  // Exact FixTrack failure shape: state becomes visible and routing proceeds,
                  // but a later passive effect never commits it to storage before unmount.
                });
              </script>
            `,
          });
        }
        if (pathname.endsWith('/requests')) {
          return route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: '<main><p>Seed request</p></main>',
          });
        }
        return route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<main><a href="/preview/fixtrack/requests/new">New Request</a></main>',
        });
      });
      await page.goto('https://example.test/preview/fixtrack/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/fixtrack/',
        { verifyReloadPersistence: true },
      );
      expect(result.actions).toEqual([
        'reload-persistence:create-route:New Request',
        'reload-persistence:inline-create:Create Request',
      ]);
      expect(result.errors).toEqual([
        'Create Request inline create workflow lost its visible item after reload',
      ]);
    } finally {
      await browser.close();
    }
  });

  it('does not probe an unrelated same-preview account route as persisted app data', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.route('https://example.test/preview/fixtrack/**', (route) => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<main><a href="/preview/fixtrack/signup">Create account</a></main>',
      }));
      await page.goto('https://example.test/preview/fixtrack/');
      const before = page.url();
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/fixtrack/',
        { verifyReloadPersistence: true },
      );
      expect(result).toEqual({
        actions: [],
        errors: [],
        warnings: ['requested reload persistence, but no safe editable field, checkbox, state action, or inline create workflow could be verified'],
      });
      expect(page.url()).toBe(before);
    } finally {
      await browser.close();
    }
  });

  it('uses business identifiers and valid numeric steps, then catches ignored reload persistence', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main><button id="new">New load</button><ul id="loads"></ul></main>
      <script>
        const seed = [{ reference: 'RB-1001', customer: 'Seed Clinic', weight: 800 }];
        let loads = [...seed];
        const render = () => {
          document.querySelector('#loads').innerHTML = loads.map((load) => (
            '<li>' + load.reference + ' — ' + load.customer + ' — ' + load.weight + '</li>'
          )).join('');
        };
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.innerHTML = '<form id="load-form"><label>Reference<input name="reference" required></label><label>Customer<input name="customer" required></label><label>Weight<input name="weight" type="number" min="0" step="100" required></label></form><button type="submit" form="load-form">Create load</button>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const load = { reference: String(data.get('reference')), customer: String(data.get('customer')), weight: Number(data.get('weight')) };
            loads.push(load);
            localStorage.setItem('routeboard-loads', JSON.stringify(loads));
            dialog.remove();
            render();
          });
        });
        // Exact failure shape: persisted records are ignored after reload.
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/loads/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/loads/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/loads/',
        { verifyReloadPersistence: true },
      );
      expect(result.actions).toEqual(expect.arrayContaining([
        'primary-button:New load',
        'primary-form-submit:Create load',
      ]));
      expect(result.errors).toContain(
        'New load primary workflow created an item but it was not visible after reload; verify persisted-data rehydration and the initial rendered collection',
      );
    } finally {
      await browser.close();
    }
  });

  it('fails a visible create submit button that does not own the dialog form', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button id="new">New call</button><ul id="items"></ul></main>
        <script>
          document.querySelector('#new').addEventListener('click', () => {
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.innerHTML = '<form id="call-form"><label>Title<input name="title" required></label></form><div><button type="submit">Add call</button></div>';
            document.body.append(dialog);
            dialog.querySelector('form').addEventListener('submit', (event) => {
              event.preventDefault();
              document.querySelector('#items').insertAdjacentHTML('beforeend', '<li>created</li>');
            });
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/field-call/',
      );
      expect(result.actions).toEqual(['primary-button:New call']);
      expect(result.errors).toContain(
        'New call primary submit action "Add call" does not own its visible form; place it inside the form or associate it with a stable form id',
      );
      expect(await page.locator('#items').innerText()).toBe('');
    } finally {
      await browser.close();
    }
  });

  it('uses a Description field as the primary value and catches ignored persisted data', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main>
        <button id="new">New expense</button>
        <input id="search" type="search" aria-label="Search expenses" />
        <p id="shown"></p>
        <ul id="items"></ul>
      </main>
      <script>
        const seed = [{ description: 'Seed expense' }];
        let expenses = [...seed];
        let query = '';
        const render = () => {
          const visible = expenses.filter((item) => item.description.toLowerCase().includes(query.toLowerCase()));
          document.querySelector('#shown').textContent = visible.length + ' of ' + expenses.length + ' shown';
          document.querySelector('#items').innerHTML = visible.map((item) => '<li>' + item.description + '</li>').join('');
        };
        document.querySelector('#search').addEventListener('input', (event) => {
          query = event.currentTarget.value;
          render();
        });
        document.querySelector('#new').addEventListener('click', () => {
          const dialog = document.createElement('div');
          dialog.setAttribute('role', 'dialog');
          dialog.innerHTML = '<form><label for="description">Description</label><input id="description" name="description" required><label for="requester">Requested by</label><input id="requester" name="requester" required><button type="submit">Submit expense</button></form>';
          document.body.append(dialog);
          dialog.querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            expenses.unshift({ description: String(data.get('description')) });
            localStorage.setItem('expenses', JSON.stringify(expenses));
            dialog.remove();
            render();
          });
        });
        // Exact failure shape: writes localStorage but reload ignores it.
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toEqual(expect.arrayContaining([
        'primary-button:New expense',
        'primary-form-submit:Submit expense',
        'search-filter-results',
      ]));
      expect(result.errors).toContain(
        'New expense primary workflow created an item but it was not visible after reload; verify persisted-data rehydration and the initial rendered collection',
      );
    } finally {
      await browser.close();
    }
  });

  it('proves create, filtered Approve state, reload persistence, and search', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const html = `
      <main id="app"></main>
      <script>
        const key = 'spenddesk-expenses';
        let expenses = JSON.parse(localStorage.getItem(key) || '[{"id":"EXP-1","description":"Seed expense","status":"pending"}]');
        let selectedId = null;
        let statusFilter = 'pending';
        let query = '';
        const save = () => localStorage.setItem(key, JSON.stringify(expenses));
        const render = () => {
          const visible = expenses.filter((item) => (
            item.status === statusFilter && item.description.toLowerCase().includes(query.toLowerCase())
          ));
          const selected = expenses.find((item) => item.id === selectedId);
          document.querySelector('#app').innerHTML = [
            '<button id="new">New expense</button>',
            '<input id="search" type="search" aria-label="Search expenses" value="' + query + '">',
            '<button id="pending-filter">pending</button><button id="approved-filter">approved</button>',
            '<p id="shown">' + visible.length + ' of ' + expenses.length + ' shown</p>',
            '<ul id="items">' + visible.map((item) => '<li><button data-id="' + item.id + '">' + item.description + '</button></li>').join('') + '</ul>',
            selected ? '<aside aria-label="Expense details"><h2>' + selected.description + '</h2><span>' + selected.status + '</span><button id="approve"' + (selected.status === 'approved' ? ' disabled' : '') + '>Approve</button></aside>' : '',
          ].join('');
        };
        document.addEventListener('input', (event) => {
          if (event.target.id !== 'search') return;
          query = event.target.value;
          const visible = expenses.filter((item) => (
            item.status === statusFilter && item.description.toLowerCase().includes(query.toLowerCase())
          ));
          document.querySelector('#shown').textContent = visible.length + ' of ' + expenses.length + ' shown';
          document.querySelector('#items').innerHTML = visible.map((item) => '<li><button data-id="' + item.id + '">' + item.description + '</button></li>').join('');
        });
        document.addEventListener('click', (event) => {
          const button = event.target.closest('button');
          if (!button) return;
          if (button.id === 'new') {
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.innerHTML = '<form><label for="description">Description</label><input id="description" name="description" required><label for="amount">Amount</label><input id="amount" name="amount" type="number" required><label for="requester">Requested by</label><input id="requester" name="requester" required><button type="submit">Submit expense</button></form>';
            document.body.append(dialog);
            dialog.querySelector('form').addEventListener('submit', (submitEvent) => {
              submitEvent.preventDefault();
              const data = new FormData(submitEvent.currentTarget);
              const created = { id: 'EXP-' + (expenses.length + 1), description: String(data.get('description')), status: 'pending' };
              expenses.unshift(created);
              selectedId = created.id;
              save();
              dialog.remove();
              render();
            });
            return;
          }
          if (button.dataset.id) {
            selectedId = button.dataset.id;
            render();
            return;
          }
          if (button.id === 'pending-filter' || button.id === 'approved-filter') {
            statusFilter = button.id.replace('-filter', '');
            render();
            return;
          }
          if (button.id === 'approve') {
            expenses = expenses.map((item) => item.id === selectedId ? { ...item, status: 'approved' } : item);
            save();
            render();
          }
        });
        render();
      </script>
    `;
    try {
      await page.route('https://example.test/preview/project/', (route) => (
        route.fulfill({ status: 200, contentType: 'text/html', body: html })
      ));
      await page.goto('https://example.test/preview/project/');
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result).toEqual({
        actions: [
          'primary-button:New expense',
          'primary-form-submit:Submit expense',
          'primary-reload-persisted',
          'primary-state-action:Approve',
          'primary-state-filter:approved',
          'primary-state-reload-persisted',
          'search-filter-results',
        ],
        errors: [],
      });
      expect(await page.locator('body').innerText()).toContain('Codebase QA');
    } finally {
      await browser.close();
    }
  });

  it('does not submit a create dialog containing an unsafe external-contact field', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button id="new">Create invite</button></main>
        <script>
          document.querySelector('#new').addEventListener('click', () => {
            document.body.insertAdjacentHTML('beforeend', '<div role="dialog"><form><label for="title">Title</label><input id="title" name="title" required><label for="email">Email</label><input id="email" name="email" type="email" required><button type="submit">Create invite</button></form></div>');
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result).toEqual({ actions: ['primary-button:Create invite'], errors: [] });
      expect(await page.locator('input[type="email"]').inputValue()).toBe('');
    } finally {
      await browser.close();
    }
  });

  it('submits a local reservation form with synthetic contact values and catches missing FormData names', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button id="new" aria-label="Create reservation">+ New</button><ul id="items"></ul></main>
        <script>
          document.querySelector('#new').addEventListener('click', () => {
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            dialog.innerHTML = '<form><label for="name">Customer Name</label><input id="name" required><label for="email">Email</label><input id="email" type="email" required><label for="phone">Phone</label><input id="phone" type="tel"><button type="submit">Create Reservation</button></form>';
            document.body.append(dialog);
            dialog.querySelector('form').addEventListener('submit', (event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              const name = String(data.get('name') || '').trim();
              const email = String(data.get('email') || '').trim();
              if (!name || !email) return;
              document.querySelector('#items').insertAdjacentHTML('beforeend', '<li>' + name + '</li>');
              dialog.remove();
            });
          });
        </script>
      `);
      const result = await exerciseSupportedPreviewInteractions(
        page,
        'https://example.test/preview/project/',
      );
      expect(result.actions).toEqual([
        'primary-button:Create reservation',
        'primary-form-submit:Create Reservation',
      ]);
      expect(result.errors).toContain(
        'Create reservation primary form submission did not close the dialog and create a visible item',
      );
      expect(await page.locator('#email').inputValue()).toBe('qa@example.invalid');
      expect(await page.locator('#phone').inputValue()).toBe('+1 202-555-0100');
    } finally {
      await browser.close();
    }
  });

  it('measures exact tablet overflow in a rendered browser', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <style>html, body { margin: 0; }</style>
        <main style="width: 771px"><p>Rendered customer dashboard content</p></main>
      `);
      const errors = await collectResponsiveViewportErrors(
        page,
        'https://example.test/preview/project/',
        { width: 768, height: 1024 },
        'tablet',
      );
      expect(errors).toEqual(expect.arrayContaining([
        expect.stringContaining('tablet horizontal overflow'),
      ]));
      expect(errors[0]).toContain('Widest visible element: html > body > main');
    } finally {
      await browser.close();
    }
  });

  it('waits for a short off-canvas navigation transition before measuring clipping', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 375, height: 844 });
      await page.setContent(`
        <style>
          html, body { margin: 0; }
          aside { width: 256px; height: 844px; transition: transform 300ms linear; }
        </style>
        <aside><nav><a href="#dashboard">Dashboard</a></nav></aside>
        <script>
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              document.querySelector('aside').style.transform = 'translateX(-100%)';
            });
          });
        </script>
      `);

      const errors = await collectResponsiveViewportErrors(
        page,
        'https://example.test/preview/project/',
        { width: 375, height: 844 },
        'mobile',
      );
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  it('names a fully off-screen closed drawer when it expands document width', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 375, height: 844 });
      await page.setContent(`
        <style>
          html, body { margin: 0; }
          #drawer { position: absolute; left: 375px; width: 288px; height: 844px; }
        </style>
        <main><h1>Support inbox</h1><p>Customer conversations</p></main>
        <aside id="drawer"><nav><a href="#pricing">Pricing</a></nav></aside>
      `);

      const errors = await collectResponsiveViewportErrors(
        page,
        'https://example.test/preview/project/',
        { width: 375, height: 844 },
        'mobile',
      );
      expect(errors[0]).toContain('document scrollWidth is 663px');
      expect(errors[0]).toContain('aside#drawer');
      expect(errors[0]).toContain('288px past the right edge');
    } finally {
      await browser.close();
    }
  });

  it('treats same-document hash routes as valid SPA routes', () => {
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/index.html',
      'http://localhost:3001/preview/p/index.html#/about',
    )).toBe(true);
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/index.html',
      'http://localhost:3001/preview/p/index.html#',
    )).toBe(true);
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/index.html',
      'http://localhost:3001/preview/p/about',
    )).toBe(false);
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/services#development',
      'http://localhost:3001/preview/p/services#strategy',
    )).toBe(true);
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/#/dashboard',
      'http://localhost:3001/preview/p/#/dashboard',
    )).toBe(true);
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/#/dashboard',
      'http://localhost:3001/preview/p/dashboard',
    )).toBe(false);
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/?mode=one#/dashboard',
      'http://localhost:3001/preview/p/?mode=two#/dashboard',
    )).toBe(false);
    expect(isSameDocumentHashRoute(
      'http://localhost:3001/preview/p/dashboard',
      'http://localhost:3001/preview/p/dashboard',
    )).toBe(false);
  });

  it('maps absolute app links back under the preview prefix for route coverage', () => {
    expect(samePreviewOriginUrl(
      'http://localhost:3001/preview/p/',
      '/category/fashion',
    )).toBe('http://localhost:3001/preview/p/category/fashion');
    expect(samePreviewOriginUrl(
      'http://localhost:3001/preview/p/',
      '/',
    )).toBe('http://localhost:3001/preview/p/');
    expect(samePreviewOriginUrl(
      'http://localhost:3001/preview/p/',
      '/_next/static/app.js',
    )).toBeNull();
  });

  it('derives expected preview capabilities from high-confidence prompt intent', () => {
    expect(expectedCapabilitiesFromIntent('Build a creator analytics/search dashboard with category filtering')).toEqual([
      'search',
      'filter',
      'analytics',
    ]);
    expect(expectedCapabilitiesFromIntent('Build a website for an analytics agency')).toEqual([]);
    expect(expectedCapabilitiesFromIntent('Build a performance-minded developer tool')).toEqual([]);
    expect(expectedCapabilitiesFromIntent(
      'Make shipment notes persist after a browser reload while preserving receiving statuses.',
    )).toEqual(['reload-persistence']);
    expect(expectedCapabilitiesFromIntent(
      'Autosave the unsaved draft notes while typing and restore them after a browser reload.',
    )).toEqual(['reload-persistence', 'editable-draft-persistence']);
    expect(expectedCapabilitiesFromIntent(
      'Let users create a request, assign an owner, change priority and status, and persist records and edits across reloads.',
    )).toEqual(['reload-persistence', 'analytics']);
  });

  it('keeps delivery QA narrow while retaining release and game interaction coverage', () => {
    expect(browserAuditPlan('delivery', ['reload-persistence'])).toMatchObject({
      hydration: true,
      links: false,
      intent: false,
      seo: false,
      a11y: false,
      responsiveRoot: true,
      responsiveRoutes: false,
      coreInteraction: true,
      interactions: true,
    });
    expect(browserAuditPlan('delivery', ['game'])).toMatchObject({
      intent: true,
      responsiveRoot: true,
      coreInteraction: false,
      interactions: true,
    });
    expect(browserAuditPlan('release', ['reload-persistence'])).toMatchObject({
      links: true,
      intent: true,
      seo: true,
      a11y: true,
      responsiveRoot: true,
      responsiveRoutes: true,
      coreInteraction: true,
      interactions: true,
    });
  });

  it('catches a DockLedger-style undeclared parent binding through one core detail action', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <button type="button">Add Shipment</button>
          <button type="button" id="details">View shipment PO-QA-820</button>
        </main>
        <script>
          document.querySelector('#details').addEventListener('click', () => {
            appState.selectedShipmentId = 'PO-QA-820';
          });
        </script>
      `);
      const result = await exerciseDeliveryCoreInteraction(page);
      expect(result.actions).toEqual(['core-button:View shipment PO-QA-820']);
      expect(result.errors).toEqual(expect.arrayContaining([
        expect.stringContaining('appState is not defined'),
        expect.stringContaining('produced no observable UI transition'),
      ]));
    } finally {
      await browser.close();
    }
  });

  it('leaves create, navigation, and destructive controls untouched in the core probe', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <button type="button">Add shipment</button>
          <button type="button">Open menu</button>
          <button type="button">Delete order</button>
        </main>
      `);
      expect(await exerciseDeliveryCoreInteraction(page)).toEqual({ actions: [], errors: [] });
    } finally {
      await browser.close();
    }
  });

  it('derives developer-tool capabilities without falling into generic analytics intent', () => {
    const prompt = [
      'Build a TypeScript developer tool with a clean input area with validation and instant feedback.',
      'Real-time output updates as inputs change.',
      'Add copy-to-clipboard, recent operation history in localStorage, a dark/light mode toggle,',
      'a split-pane layout, and Prism.js syntax highlighting.',
    ].join(' ');

    expect(expectedCapabilitiesFromIntent(prompt)).toEqual([
      'input-validation',
      'live-output',
      'copy',
      'history',
      'theme-toggle',
      'workspace-layout',
      'syntax-highlight',
    ]);
  });

  it('summarizes missing prompt intent into repairable maturity findings', () => {
    const errors = summarizePreviewIntentFindings({
      expectedIntent: 'Build an analytics search tool',
      signals: {
        hasSearchControl: false,
        hasFilterControl: false,
        hasAnalyticsSurface: false,
      },
      routeUrl: 'http://localhost:3001/preview/p/',
    });

    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('search experience');
    expect(errors[1]).toContain('analytics/dashboard');
  });

  it('summarizes missing developer-tool intent with concrete repair targets', () => {
    const errors = summarizePreviewIntentFindings({
      expectedCapabilities: [
        'input-validation',
        'live-output',
        'copy',
        'history',
        'theme-toggle',
        'workspace-layout',
        'syntax-highlight',
      ],
      signals: {
        hasInputControl: true,
        hasValidationFeedback: false,
        hasOutputSurface: false,
        hasCopyControl: false,
        hasHistorySurface: false,
        hasThemeToggle: false,
        hasWorkspaceLayout: false,
        hasSyntaxHighlighting: false,
      },
      routeUrl: 'http://localhost:3001/preview/p/',
    });

    expect(errors).toHaveLength(7);
    expect(errors.join('\n')).toContain('input validation');
    expect(errors.join('\n')).toContain('real-time output');
    expect(errors.join('\n')).toContain('copy-to-clipboard');
    expect(errors.join('\n')).toContain('history');
    expect(errors.join('\n')).toContain('dark/light');
    expect(errors.join('\n')).toContain('syntax-highlighted');
  });

  it('passes preview intent when expected surfaces are visible', () => {
    const errors = summarizePreviewIntentFindings({
      expectedIntent: 'Build an analytics search tool',
      signals: {
        hasSearchControl: true,
        hasFilterControl: true,
        hasAnalyticsSurface: true,
      },
    });

    expect(errors).toEqual([]);
  });

  it('combines original and follow-up prompts as maturity intent context', () => {
    expect(previewIntentFromSession({
      originalPrompt: 'Build a creator analytics dashboard',
      lastFollowUpPrompt: 'Add realtime search',
      currentPlan: 'Include category filtering',
    })).toBe('Build a creator analytics dashboard\nAdd realtime search\nInclude category filtering');
  });
});

describe('interaction transition wait — navigation race (audit P0.4)', () => {
  const fakePage = (evaluate: () => Promise<string>) => ({
    waitForTimeout: async () => {},
    evaluate,
  });

  it('treats a destroyed execution context as a successful transition', async () => {
    // A click that triggers real navigation destroys the JS context the
    // poller evaluates in. That is the strongest possible evidence the UI
    // transitioned — it must never be reported as "no observable transition".
    const page = fakePage(async () => {
      throw new Error('Execution context was destroyed, most likely because of a navigation.');
    });
    await expect(waitForPreviewInteractionTransition(page as any, '{"url":"/"}', 300)).resolves.toBe(true);
  });

  it('classifies navigation-teardown errors and only those', () => {
    expect(isDestroyedContextTransitionError(new Error('Execution context was destroyed, most likely because of a navigation.'))).toBe(true);
    expect(isDestroyedContextTransitionError(new Error('frame was detached'))).toBe(true);
    expect(isDestroyedContextTransitionError(new Error('net::ERR_CONNECTION_REFUSED'))).toBe(false);
    expect(isDestroyedContextTransitionError(new Error('Timeout 2000ms exceeded'))).toBe(false);
    expect(isDestroyedContextTransitionError(null)).toBe(false);
  });

  it('keeps polling through transient capture failures instead of bailing on the first', async () => {
    let calls = 0;
    const page = fakePage(async () => {
      calls += 1;
      if (calls < 3) throw new Error('Protocol error: something transient');
      return '{"url":"/after"}';
    });
    await expect(waitForPreviewInteractionTransition(page as any, '{"url":"/"}', 1000)).resolves.toBe(true);
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it('still times out quietly when nothing ever changes', async () => {
    const page = fakePage(async () => '{"url":"/"}');
    await expect(waitForPreviewInteractionTransition(page as any, '{"url":"/"}', 200)).resolves.toBe(false);
  });
});

describe('console error demotion (audit P1a)', () => {
  it('demotes app-authored console.error output to an advisory warning', () => {
    // An app that logs its own validation failure is not a broken app. The
    // blanket console.error gate hard-failed working builds on their own
    // logging (and on fallout from QA's synthetic form submissions).
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: ['Validation failed: name is required'],
    });
    expect(r.ok).toBe(true);
    expect((r.warnings || []).map((w: any) => w.code)).toContain('browser-console-error');
  });

  it('keeps uncaught-crash console output blocking', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: ['Uncaught TypeError: cart.items is undefined'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-runtime-error');
  });

  it('keeps React error-boundary crash logs blocking', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: ['The above error occurred in the <ProductList> component'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-runtime-error');
  });
});

describe('external resource demotion (audit P1b)', () => {
  it('demotes cross-origin resource failures to an advisory warning', () => {
    // A CDN image 403ing the sandbox is not the user's bug.
    const r = summarizeBrowserRuntimeFindings({
      previewOrigin: 'http://localhost:3001',
      pageErrors: [],
      consoleErrors: [],
      resourceErrors: ['403 image https://images.example-cdn.com/hero.jpg'],
    });
    expect(r.ok).toBe(true);
    expect((r.warnings || []).map((w: any) => w.code)).toContain('browser-external-resource-error');
  });

  it('keeps same-origin resource failures blocking', () => {
    const r = summarizeBrowserRuntimeFindings({
      previewOrigin: 'http://localhost:3001',
      pageErrors: [],
      consoleErrors: [],
      resourceErrors: ['404 script http://localhost:3001/preview/p/assets/index.js'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-resource-error');
  });

  it('treats all resource failures as blocking when the preview origin is unknown', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      resourceErrors: ['403 image https://images.example-cdn.com/hero.jpg'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-resource-error');
  });
});

describe('guessed interaction demotion (audit P1c)', () => {
  it('routes core-interaction probe failures to advisory warnings via findings buckets', () => {
    // The guessed "View details" click was the top false-positive source and
    // cannot detect a dead button (any ticking timestamp passes it). Probe
    // findings surface as warnings; they must not hard-fail a build.
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      interactionWarnings: [
        '"View details" core interaction produced no observable UI transition',
      ],
    });
    expect(r.ok).toBe(true);
    expect((r.warnings || []).map((w: any) => w.code)).toContain('browser-interaction-unverified');
  });
});

describe('engine crash promotion (audit P1d)', () => {
  it('classifies engine-crash findings', () => {
    expect(isEngineCrashFinding('Requested a playable game, but interacting with it (click + Space) threw a runtime error: canvas switched to a near-solid blue engine error frame')).toBe(true);
    expect(isEngineCrashFinding('requested search capability but no search input was found')).toBe(false);
  });

  it('hard-fails on an engine crash frame even though intent findings are advisory', () => {
    // Written for the incident where the engine swallowed the exception and
    // painted its fatal frame: the one signal designed to catch it was filed
    // as an advisory intent note and could never fail a build.
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      engineCrashErrors: ['Requested a playable game, but interacting with it (click + Space) threw a runtime error: canvas switched to a near-solid blue engine error frame'],
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('browser-engine-crash');
    expect(r.evidence).toContain('blue engine error frame');
  });
});

describe('audit infra failures are not app defects (audit P1e)', () => {
  it('demotes content/hydration audit crashes to advisory instead of blaming the app', () => {
    const r = summarizeBrowserRuntimeFindings({
      pageErrors: [],
      consoleErrors: [],
      contentErrors: ['content audit failed at http://localhost:3001/preview/p/: Execution context was destroyed'],
      interactionErrors: ['hydration audit failed at http://localhost:3001/preview/p/: Target closed'],
    });
    expect(r.ok).toBe(true);
    expect((r.warnings || []).map((w: any) => w.code)).toContain('browser-audit-infra-error');
  });
});

describe('synthetic interaction fallout containment (audit P1f)', () => {
  it('demotes page/console errors raised during QA-initiated probes to warnings', () => {
    const findings: any = {
      pageErrors: ['boot crash before probes'],
      consoleErrors: [],
      interactionWarnings: [],
    };
    const marks = { pageErrors: findings.pageErrors.length, consoleErrors: 0 };
    // QA fills a form with fixture garbage and the app correctly reports it.
    findings.pageErrors.push('Uncaught Error: invalid demo submission');
    findings.consoleErrors.push('Validation failed: date is in the past');

    demoteInteractionPhaseFindings(findings, marks);

    // Pre-probe breakage still blocks; probe fallout becomes advisory.
    expect(findings.pageErrors).toEqual(['boot crash before probes']);
    expect(findings.consoleErrors).toEqual([]);
    expect(findings.interactionWarnings.join('\n')).toContain('invalid demo submission');
    expect(findings.interactionWarnings.join('\n')).toContain('during synthetic interaction probe');
  });
});

describe('smoke timeout honesty (audit T1.1)', () => {
  it('returns the real defect when partial findings already contain one', () => {
    const result = resolveSmokeTimeoutResult({
      overallTimeoutMs: 120_000,
      progress: {
        routesAudited: 2,
        findings: {
          pageErrors: ['Uncaught TypeError: cart is undefined'],
          consoleErrors: [],
        },
      },
    });
    // A stall after a detected crash must surface the crash — actionable
    // evidence — not a generic timeout that burns an infra retry.
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('browser-runtime-error');
    expect(result.evidence).toContain('cart is undefined');
  });

  it('marks the timeout partial-clean when at least one route audited clean', () => {
    const result = resolveSmokeTimeoutResult({
      overallTimeoutMs: 120_000,
      progress: { routesAudited: 2, findings: { pageErrors: [], consoleErrors: [] } },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('browser-smoke-timeout');
    expect(result.partialCleanRoutes).toBe(2);
    expect(result.evidence).toContain('2 route(s) audited clean');
  });

  it('keeps the plain timeout when nothing was audited', () => {
    const result = resolveSmokeTimeoutResult({
      overallTimeoutMs: 120_000,
      progress: { routesAudited: 0, findings: null },
    });
    expect(result.reason).toBe('browser-smoke-timeout');
    expect(result.partialCleanRoutes).toBeUndefined();
  });
});

describe('HTTP smoke content discipline (audit T1.2)', () => {
  const page = (body: string) => `<!DOCTYPE html><html><head><title>App</title></head><body>${body}</body></html>`;

  it('does not fail a healthy page whose script payload serializes an error string', async () => {
    // __NEXT_DATA__ / RSC flight payloads routinely contain serialized
    // error text; the old regex matched it anywhere in the raw HTML and
    // flipped previewState to failed on a working app.
    const html = page(`<div id="root"><h1>Dashboard</h1><p>${'real content '.repeat(30)}</p></div>
      <script id="__NEXT_DATA__" type="application/json">{"err":"TypeError: cart is undefined at checkout.js:14"}</script>`);
    const smoke = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(smoke.ok).toBe(true);
  });

  it('does not fail a large content page that quotes an error name in prose', async () => {
    const html = page(`<main><h1>JS Guide</h1><p>${'A TypeError: happens when a value has the wrong type. '.repeat(60)}</p></main>`);
    const smoke = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(smoke.ok).toBe(true);
  });

  it('still fails a genuine small SSR error page', async () => {
    const html = page('<pre>TypeError: Cannot read properties of undefined (reading &#39;map&#39;)\n    at Home (/app/page.tsx:12:9)</pre>');
    const smoke = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(smoke.ok).toBe(false);
    expect(smoke.reason).toBe('render-error');
    expect(smoke.evidence).toContain('TypeError');
  });

  it('still fails unambiguous framework error signatures regardless of size', async () => {
    const html = page(`<div>${'filler '.repeat(800)}</div><p>Error occurred prerendering page "/pricing"</p>`);
    const smoke = await smokePreview({ url: 'http://x/', fetchFn: fetchReturning(html) });
    expect(smoke.ok).toBe(false);
    expect(smoke.reason).toBe('render-error');
  });
});

describe('chrome-without-content detection (audit T1.3)', () => {
  it('flags a page that renders nav chrome but no mounted content', async () => {
    // The most common total-failure shape we shipped: the SPA root throws
    // before mount, but the static header/nav still renders, so both the
    // HTTP smoke and the whole-page blank check passed.
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent('<header><nav><a href="/">Acme Tracker</a><a href="/about">About</a></nav></header><div id="root"></div>');
      const errors = await collectContentErrors(page, 'https://example.test/preview/project/');
      expect(errors.join('\n')).toContain('blank content area');
      expect(errors.join('\n')).toContain('failed to mount');
    } finally {
      await browser.close();
    }
  });

  it('does not flag a page with chrome and real content', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent('<header><nav><a href="/">Acme Tracker</a></nav></header><main><h1>Shipments</h1><p>Twelve shipments are in transit today across four regions.</p></main>');
      const errors = await collectContentErrors(page, 'https://example.test/preview/project/');
      expect(errors.join('\n')).not.toContain('blank content area');
    } finally {
      await browser.close();
    }
  });

  it('does not flag a game whose content is a canvas', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent('<header><nav>Blast Runner</nav></header><canvas width="640" height="480"></canvas>');
      const errors = await collectContentErrors(page, 'https://example.test/preview/project/');
      expect(errors.join('\n')).not.toContain('blank content area');
    } finally {
      await browser.close();
    }
  });
});
