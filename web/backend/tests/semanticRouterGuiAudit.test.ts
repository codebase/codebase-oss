import { describe, expect, it } from 'vitest';
import {
  captureInteractionState,
  collectClientHydrationErrors,
  collectViewportFacts,
  exerciseNamedInteraction,
  exerciseInteractions,
  isExpectedSignedOutAuthAbort,
  isExpectedSignedOutAuthProbe,
  isInsidePreviewNamespace,
  isTransientGuiPreviewFailure,
  normalizeCollectedRoutes,
  previewNamespace,
  sameRouteIdentity,
  selectHistoryAuditRoutes,
  summarizeBackForwardNavigation,
  summarizeGuiEvidence,
  waitForInteractionToSettle,
  waitForLoadingUiToSettle,
} from '../scripts/semantic-router-gui-audit.mjs';

describe('semantic router GUI audit', () => {
  it('ignores only the exact preview-local signed-out auth status probe', () => {
    const namespace = 'https://dev.codebase.design/preview/example/';
    expect(isExpectedSignedOutAuthProbe({
      status: 401,
      resourceType: 'fetch',
      url: `${namespace}api/auth/me`,
    }, namespace)).toBe(true);
    expect(isExpectedSignedOutAuthProbe({
      status: 401,
      resourceType: 'fetch',
      url: `${namespace}api/billing`,
    }, namespace)).toBe(false);
    expect(isExpectedSignedOutAuthProbe({
      status: 401,
      resourceType: 'fetch',
      url: 'https://attacker.example/preview/example/api/auth/me',
    }, namespace)).toBe(false);
    expect(isExpectedSignedOutAuthProbe({
      status: 403,
      resourceType: 'fetch',
      url: `${namespace}api/auth/me`,
    }, namespace)).toBe(false);
  });

  it('fails closed when navigation leaves the exact generated preview namespace', () => {
    const root = 'https://dev.codebase.design/preview/abc12345/';
    expect(isInsidePreviewNamespace(root, root)).toBe(true);
    expect(isInsidePreviewNamespace(`${root}login?next=%2Fdashboard`, root)).toBe(true);
    expect(isInsidePreviewNamespace('https://dev.codebase.design/login', root)).toBe(false);
    expect(isInsidePreviewNamespace('https://dev.codebase.design/preview/other/login', root)).toBe(false);

    const summary = summarizeGuiEvidence({
      url: root,
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: [],
      consoleWarnings: [],
      badResponses: [],
      failedRequests: [],
      namespaceEscapes: [{
        expectedNamespace: root,
        finalUrl: 'https://dev.codebase.design/login',
      }],
      viewports: [],
      routes: [],
      interactions: [],
    });
    expect(summary.ok).toBe(false);
    expect(summary.errors).toContain(
      'namespace: escaped generated preview to https://dev.codebase.design/login',
    );
  });

  it('keeps expected signed-out auth probes in evidence without failing the GUI summary', () => {
    const evidence = {
      url: 'https://dev.codebase.design/preview/example/',
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: ['Failed to load resource: the server responded with a status of 401 ()'],
      consoleWarnings: [],
      badResponses: [{
        status: 401,
        resourceType: 'fetch',
        url: 'https://dev.codebase.design/preview/example/api/auth/me',
      }],
      failedRequests: [],
      recoveredNavigationAborts: [],
      viewports: [{ rendered: true, failures: [] }],
      routes: [{ ok: true, directReload: true }],
      routesTruncated: false,
      interactionTargets: 1,
      interactions: ['button:Sign in'],
      backForward: { ok: true },
    };
    expect(summarizeGuiEvidence(evidence)).toMatchObject({ ok: true, badResponses: [] });
  });

  it('ignores only a completed-preview local auth fetch aborted by navigation', () => {
    const namespace = 'https://dev.codebase.design/preview/example/';
    const authAbort = {
      error: 'net::ERR_ABORTED',
      resourceType: 'fetch',
      url: `${namespace}api/auth/me`,
    };
    expect(isExpectedSignedOutAuthAbort(authAbort, namespace)).toBe(true);
    expect(isExpectedSignedOutAuthAbort({ ...authAbort, resourceType: 'document' }, namespace)).toBe(false);
    expect(isExpectedSignedOutAuthAbort({ ...authAbort, url: `${namespace}api/cart` }, namespace)).toBe(false);
    expect(isExpectedSignedOutAuthAbort({ ...authAbort, url: 'https://attacker.example/api/auth/me' }, namespace)).toBe(false);

    const evidence = {
      url: namespace,
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [authAbort],
      viewports: [{ name: 'desktop', rendered: true, failures: [] }],
      routes: [{ url: namespace, ok: true, directReload: true }],
      routesTruncated: false,
      interactionTargets: 1,
      interactions: ['search-fill'],
    };
    expect(summarizeGuiEvidence(evidence).failedRequests).toEqual([]);
    expect(summarizeGuiEvidence(evidence).ok).toBe(true);
    expect(summarizeGuiEvidence({
      ...evidence,
      routes: [{ url: namespace, ok: true, directReload: false }],
    }).failedRequests).toEqual([authAbort]);
  });
  it('records tiny document overflow without failing until it exceeds four pixels', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await page.setContent('<style>body{margin:0}</style><main style="width:394px;height:500px">Dashboard</main>');
      await expect(collectViewportFacts(page)).resolves.toMatchObject({
        clientWidth: 390,
        scrollWidth: 394,
        overflowPx: 4,
        horizontalOverflow: false,
      });
      await page.setContent('<style>body{margin:0}</style><main style="width:395px;height:500px">Dashboard</main>');
      await expect(collectViewportFacts(page)).resolves.toMatchObject({
        clientWidth: 390,
        scrollWidth: 395,
        overflowPx: 5,
        horizontalOverflow: true,
      });
    } finally {
      await browser.close();
    }
  });

  it('waits for a multi-element loading skeleton before measuring the final UI', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main>
          <div class="animate-pulse">Loading card</div>
          <div class="animate-pulse">Loading table</div>
        </main>
        <script>
          setTimeout(() => {
            document.querySelector('main').innerHTML = '<h1>Creator Analytics</h1><p>Revenue and audience metrics are ready.</p>';
          }, 300);
        </script>
      `);
      const startedAt = Date.now();
      await waitForLoadingUiToSettle(page, 1_500);
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(200);
      expect(await page.locator('h1').textContent()).toBe('Creator Analytics');
    } finally {
      await browser.close();
    }
  });

  it('bounds loading-state waiting when a skeleton intentionally remains visible', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent('<div class="animate-pulse">One</div><div class="animate-pulse">Two</div>');
      const startedAt = Date.now();
      await waitForLoadingUiToSettle(page, 150);
      expect(Date.now() - startedAt).toBeLessThan(1_000);
    } finally {
      await browser.close();
    }
  });

  it('waits for a submitted interaction to reach a settled UI', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <button disabled>Signing in...</button>
        <script>
          setTimeout(() => {
            document.body.innerHTML = '<h1>Billing dashboard</h1><button>View invoices</button>';
          }, 300);
        </script>
      `);
      const before = { url: page.url(), text: 'Sign in' };
      const startedAt = Date.now();
      await expect(waitForInteractionToSettle(page, 1_500, {
        before,
        requireTransition: true,
      })).resolves.toEqual({
        settled: true,
        pending: [],
      });
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(200);
    } finally {
      await browser.close();
    }
  });

  it('does not accept a sign-in spinner that returns to the unchanged form', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent('<button>Sign in</button>');
      const before = await captureInteractionState(page);
      await page.locator('button').evaluate((button) => {
        button.textContent = 'Signing in...';
        setTimeout(() => { button.textContent = 'Sign in'; }, 75);
      });
      await expect(waitForInteractionToSettle(page, 250, {
        before,
        requireTransition: true,
      })).resolves.toEqual({ settled: false, pending: [] });
      expect(summarizeGuiEvidence({
        pageErrors: [],
        consoleErrors: [],
        badResponses: [],
        failedRequests: [],
        viewports: [{ name: 'desktop', rendered: true, failures: [] }],
        routes: [{ url: 'https://example.test/', ok: true, directReload: true }],
        routesTruncated: false,
        interactionTargets: 1,
        interactions: ['button:Sign in'],
        interactionSettlement: { settled: false, pending: [] },
      }).errors).toContain('interactions: action produced no settled state transition');
    } finally {
      await browser.close();
    }
  });

  it('rejects a generic button click that produces no observable UI transition', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent('<main><h1>Event Planner</h1><button>Add Event</button></main>');
      const before = await captureInteractionState(page);
      await expect(exerciseInteractions(page, 'dashboard')).resolves.toMatchObject({
        actions: ['button:Add Event'],
        availableTargets: 1,
        requiresTransition: true,
      });
      await expect(waitForInteractionToSettle(page, 150, {
        before,
        requireTransition: true,
      })).resolves.toEqual({ settled: false, pending: [] });
    } finally {
      await browser.close();
    }
  });

  it('accepts a primary action only after it opens observable UI', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><h1>Event Planner</h1><button>Add Event</button></main>
        <script>
          document.querySelector('button').addEventListener('click', () => {
            document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Create event form</div>');
          });
        </script>
      `);
      const before = await captureInteractionState(page);
      const interaction = await exerciseInteractions(page, 'dashboard');
      expect(interaction).toMatchObject({
        actions: ['button:Add Event'],
        requiresTransition: true,
      });
      await expect(waitForInteractionToSettle(page, 500, {
        before,
        requireTransition: interaction.requiresTransition,
      })).resolves.toEqual({ settled: true, pending: [] });
      expect(await page.locator('[role="dialog"]').count()).toBe(1);
    } finally {
      await browser.close();
    }
  });

  it('requires the named primary action and its visible dialog', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button>Add Event</button></main>
        <script>
          document.querySelector('button').addEventListener('click', () => {
            document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Create event form</div>');
          });
        </script>
      `);
      await expect(exerciseNamedInteraction(page, 'Add Event', {
        requireDialog: true,
        timeoutMs: 500,
      })).resolves.toMatchObject({
        action: 'button:Add Event',
        availableTargets: 1,
        settled: true,
        dialogVisible: true,
      });
    } finally {
      await browser.close();
    }
  });

  it('rejects a server-rendered Next control with no React client ownership', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <main><button>Add Event</button></main>
        <script src="/preview/project/_next/static/chunks/app.js"></script>
      `);
      await expect(collectClientHydrationErrors(
        page,
        'https://example.test/preview/project/',
      )).resolves.toEqual([
        'Next client hydration is missing at https://example.test/preview/project/: visible controls rendered, but React attached no event handlers.',
      ]);
      expect(summarizeGuiEvidence({
        hydrationErrors: ['visible controls rendered, but React attached no event handlers'],
        pageErrors: [],
        consoleErrors: [],
        badResponses: [],
        failedRequests: [],
        viewports: [{ name: 'desktop', rendered: true, failures: [] }],
        routes: [{ url: 'https://example.test/', ok: true, directReload: true }],
        interactionTargets: 1,
        interactions: ['button:Add Event'],
      })).toMatchObject({
        ok: false,
        errors: ['hydration: visible controls rendered, but React attached no event handlers'],
      });
    } finally {
      await browser.close();
    }
  });

  // The deadline path, tested without racing a real browser timer against a
  // 100 ms timeout (that race failed under full-suite load): the wait times
  // out, and the final look must still accept a page that has just settled.
  function pageAtDeadline(finalState: { text: string; pending: string[] }) {
    return {
      waitForFunction: async () => { throw new Error('Timeout 100ms exceeded.'); },
      waitForTimeout: async () => {},
      evaluate: async (fn: () => unknown) => (
        String(fn).includes('pendingLabel')
          ? finalState.pending
          : { url: 'https://app.test/', text: finalState.text, dialogs: [], controls: [], signature: '' }
      ),
    };
  }

  it('accepts a transition that settles on the timeout boundary', async () => {
    const before = { url: 'https://app.test/', text: 'Sign in Signing in...', signature: '' };
    await expect(waitForInteractionToSettle(
      pageAtDeadline({ text: 'Billing dashboard Invoices are ready.', pending: [] }) as any,
      100,
      { before, requireTransition: true },
    )).resolves.toEqual({ settled: true, pending: [] });
  });

  it('does not accept a page still pending when the deadline passes', async () => {
    const before = { url: 'https://app.test/', text: 'Sign in Signing in...', signature: '' };
    await expect(waitForInteractionToSettle(
      pageAtDeadline({ text: 'Sign in Signing in...', pending: ['Signing in...'] }) as any,
      100,
      { before, requireTransition: true },
    )).resolves.toMatchObject({ settled: false, pending: ['Signing in...'] });
  });

  it('waits beyond a content transition until the destination skeleton is gone', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.goto('data:text/html,<h1>Sign in</h1>');
      const before = await captureInteractionState(page);
      await page.evaluate(() => {
        document.body.innerHTML = '<div class="animate-pulse">Dashboard loading</div>';
        setTimeout(() => {
          document.body.innerHTML = '<h1>Billing dashboard</h1><p>Invoices are ready.</p>';
        }, 300);
      });
      const startedAt = Date.now();
      await expect(waitForInteractionToSettle(page, 1_500, {
        before,
        requireTransition: true,
      })).resolves.toEqual({ settled: true, pending: [] });
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(200);
      expect(await page.locator('h1').textContent()).toBe('Billing dashboard');
    } finally {
      await browser.close();
    }
  });

  it('fails GUI evidence when an interaction remains visibly pending', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent('<button aria-busy="true">Signing in...</button>');
      const settlement = await waitForInteractionToSettle(page, 150);
      expect(settlement).toEqual({ settled: false, pending: ['Signing in...'] });
      expect(summarizeGuiEvidence({
        pageErrors: [],
        consoleErrors: [],
        badResponses: [],
        failedRequests: [],
        viewports: [{ name: 'desktop', rendered: true, failures: [] }],
        routes: [{ url: 'https://example.test/', ok: true, directReload: true }],
        routesTruncated: false,
        interactionTargets: 1,
        interactions: ['button:Sign in'],
        interactionSettlement: settlement,
      }).errors).toContain('interactions: pending UI did not settle (Signing in...)');
    } finally {
      await browser.close();
    }
  });
  it('compares observed route identity without discarding hash state', () => {
    expect(sameRouteIdentity(
      'https://dev.codebase.design/preview/abc/login/',
      'https://dev.codebase.design/preview/abc/login',
    )).toBe(true);
    expect(sameRouteIdentity(
      'https://dev.codebase.design/preview/abc/#/dashboard',
      'https://dev.codebase.design/preview/abc/#/dashboard',
    )).toBe(true);
    expect(sameRouteIdentity(
      'https://dev.codebase.design/preview/abc/#/settings',
      'https://dev.codebase.design/preview/abc/#/dashboard',
    )).toBe(false);
    expect(sameRouteIdentity(
      'https://dev.codebase.design/preview/abc/login?next=%2Fbilling',
      'https://dev.codebase.design/preview/abc/login?next=%2Fdashboard',
    )).toBe(false);
  });

  it('judges history against observed redirect destinations', () => {
    expect(summarizeBackForwardNavigation({
      backUrl: 'https://dev.codebase.design/preview/abc/login',
      forwardUrl: 'https://dev.codebase.design/preview/abc/register',
      firstRoute: {
        url: 'https://dev.codebase.design/preview/abc/',
        finalUrl: 'https://dev.codebase.design/preview/abc/login',
      },
      secondRoute: {
        url: 'https://dev.codebase.design/preview/abc/register',
        finalUrl: 'https://dev.codebase.design/preview/abc/register',
      },
    })).toMatchObject({
      ok: true,
      expectedBackUrl: 'https://dev.codebase.design/preview/abc/login',
      expectedForwardUrl: 'https://dev.codebase.design/preview/abc/register',
    });
  });

  it('uses only stable non-redirected routes for browser history checks', () => {
    const root = 'https://dev.codebase.design/preview/abc/';
    expect(selectHistoryAuditRoutes([
      { url: root, finalUrl: `${root}#/login`, ok: true, directReload: true },
      { url: `${root}#/forgot-password`, finalUrl: `${root}#/forgot-password`, ok: true, directReload: true },
      { url: `${root}#/register`, finalUrl: `${root}#/register`, ok: true, directReload: true },
    ])).toEqual([
      { url: `${root}#/forgot-password`, finalUrl: `${root}#/forgot-password`, ok: true, directReload: true },
      { url: `${root}#/register`, finalUrl: `${root}#/register`, ok: true, directReload: true },
    ]);
  });

  it('keeps only unique routes inside the exact preview namespace', () => {
    const root = 'https://dev.codebase.design/preview/abc12345/';
    expect(previewNamespace(root)).toBe(root);
    expect(normalizeCollectedRoutes([
      '/preview/abc12345/accounts',
      '/preview/abc12345/accounts',
      '/settings',
      '/preview/other-project/private',
      'https://example.com/outside',
      '#',
      '#pricing',
      '/preview/abc12345/report.pdf',
    ], root)).toEqual({
      routes: [
        root,
        'https://dev.codebase.design/preview/abc12345/accounts',
        'https://dev.codebase.design/preview/abc12345/settings',
        'https://dev.codebase.design/preview/abc12345/#pricing',
      ],
      total: 4,
      truncated: false,
    });
  });

  it('fails closed when the collected route set exceeds the audit limit', () => {
    const root = 'https://dev.codebase.design/preview/abc12345/';
    const result = normalizeCollectedRoutes([
      '/preview/abc12345/one',
      '/preview/abc12345/two',
      '/preview/abc12345/three',
    ], root, 2);
    expect(result).toMatchObject({ total: 4, truncated: true });
    expect(result.routes).toHaveLength(2);
  });

  it('requires rendering, routes, interactions, and clean runtime evidence', () => {
    expect(summarizeGuiEvidence({
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [],
      viewports: [{ name: 'desktop', rendered: true, failures: [] }],
      routes: [{ url: 'https://example.test/', ok: true, directReload: true }],
      routesTruncated: false,
      interactionTargets: 1,
      interactions: ['button:Menu'],
    }).ok).toBe(true);

    const failed = summarizeGuiEvidence({
      pageErrors: ['ReferenceError: boom'],
      consoleErrors: ['Hydration failed'],
      badResponses: [{ status: 404, url: 'https://example.test/app.js' }],
      failedRequests: [{ error: 'net::ERR_ABORTED', url: 'https://example.test/accounts' }],
      viewports: [{ name: 'mobile', rendered: false, failures: ['horizontal overflow'] }],
      routes: [{ url: 'https://example.test/accounts', ok: false, directReload: false }],
      routesTruncated: true,
      interactionTargets: 1,
      interactions: [],
    });
    expect(failed.ok).toBe(false);
    expect(failed.errors.join('\n')).toMatch(/ReferenceError|Hydration|404|ERR_ABORTED|overflow|interactions/);
  });

  it('ignores only known development-console and favicon noise', () => {
    expect(summarizeGuiEvidence({
      url: 'https://example.test/preview/abc12345/',
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: [
        '[vite] failed to connect to websocket',
        'Failed to load resource: the server responded with a status of 404 ()',
      ],
      badResponses: [
        { status: 404, url: 'https://example.test/favicon.ico' },
        { status: 404, url: 'https://example.test/cdn-cgi/rum?' },
      ],
      failedRequests: [
        { error: 'net::ERR_ABORTED', resourceType: 'ping', url: 'https://example.test/cdn-cgi/rum?' },
        { error: 'net::ERR_ABORTED', resourceType: 'script', url: 'https://example.test/_next/static/chunks/main-app.js' },
        { error: 'net::ERR_ABORTED', resourceType: 'document', url: 'https://example.test/accounts' },
      ],
      recoveredNavigationAborts: ['https://example.test/accounts'],
      viewports: [{ name: 'desktop', rendered: true, failures: [] }],
      routes: [{ url: 'https://example.test/', ok: true, directReload: true }],
      routesTruncated: false,
      interactionTargets: 1,
      interactions: ['canvas-click'],
    }).ok).toBe(true);
  });

  it('fails on duplicate React key warnings without promoting generic warnings', () => {
    const base = {
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [],
      viewports: [{ name: 'desktop', rendered: true, failures: [] }],
      routes: [{ url: 'https://example.test/', ok: true, directReload: true }],
      routesTruncated: false,
      interactionTargets: 0,
      interactions: [],
    };
    expect(summarizeGuiEvidence({
      ...base,
      consoleWarnings: ['A harmless component warning'],
    }).ok).toBe(true);
    expect(summarizeGuiEvidence({
      ...base,
      consoleWarnings: ['Warning: Encountered two children with the same key, `user-alice`.'],
    })).toMatchObject({
      ok: false,
      seriousConsoleWarnings: [expect.stringContaining('user-alice')],
    });
  });

  it('accepts a same-preview document abort only after complete route coverage', () => {
    const evidence = {
      url: 'https://example.test/preview/abc12345/',
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [{
        error: 'net::ERR_ABORTED',
        resourceType: 'document',
        url: 'https://example.test/preview/abc12345/',
      }],
      viewports: [
        { name: 'desktop', rendered: true, failures: [] },
        { name: 'mobile', rendered: true, failures: [] },
      ],
      routes: [{
        url: 'https://example.test/preview/abc12345/#/login',
        ok: true,
        directReload: true,
      }],
      routesTruncated: false,
      interactionTargets: 1,
      interactions: ['button:Sign In'],
    };

    expect(summarizeGuiEvidence(evidence).ok).toBe(true);
    expect(summarizeGuiEvidence({
      ...evidence,
      routes: [{ ...evidence.routes[0], directReload: false }],
    }).errors).toEqual(expect.arrayContaining([
      expect.stringContaining('ERR_ABORTED'),
      expect.stringContaining('reload failed'),
    ]));
  });

  it('does not couple harmless Next navigation aborts to an unrelated layout failure', () => {
    const summary = summarizeGuiEvidence({
      url: 'https://example.test/preview/abc12345/',
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [
        {
          error: 'net::ERR_ABORTED',
          resourceType: 'script',
          url: 'https://example.test/_next/static/chunks/main-app.js',
        },
        {
          error: 'net::ERR_ABORTED',
          resourceType: 'fetch',
          url: 'https://example.test/preview/abc12345/accounts?_rsc=qa',
        },
      ],
      viewports: [{
        name: 'tablet',
        rendered: false,
        failures: ['horizontal overflow 771px/768px'],
      }],
      routes: [{
        url: 'https://example.test/preview/abc12345/accounts',
        ok: true,
        directReload: true,
      }],
      routesTruncated: false,
      interactionTargets: 1,
      interactions: ['button:Menu'],
    });

    expect(summary.ok).toBe(false);
    expect(summary.failedRequests).toEqual([]);
    expect(summary.errors).toEqual([
      'viewport: tablet horizontal overflow 771px/768px',
    ]);
  });

  it('ignores an obsolete Next hot-update fetch abort after complete route coverage', () => {
    const evidence = {
      url: 'https://example.test/preview/abc12345/',
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [{
        error: 'net::ERR_ABORTED',
        resourceType: 'fetch',
        url: 'https://example.test/preview/abc12345/_next/static/webpack/83e8bf9137ada073.webpack.hot-update.json',
      }],
      viewports: [{ name: 'desktop', rendered: true, failures: [] }],
      routes: [{
        url: 'https://example.test/preview/abc12345/contact',
        ok: true,
        directReload: true,
      }],
      routesTruncated: false,
      interactionTargets: 1,
      interactions: ['link:/contact'],
    };

    expect(summarizeGuiEvidence(evidence).failedRequests).toEqual([]);
    expect(summarizeGuiEvidence(evidence).ok).toBe(true);
    expect(summarizeGuiEvidence({
      ...evidence,
      routes: [{ ...evidence.routes[0], directReload: false }],
    }).failedRequests).toEqual(evidence.failedRequests);
  });

  it('keeps aborted preview assets actionable until document coverage is complete', () => {
    const summary = summarizeGuiEvidence({
      url: 'https://example.test/preview/abc12345/',
      httpStatus: 200,
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [{
        error: 'net::ERR_ABORTED',
        resourceType: 'script',
        url: 'https://example.test/preview/abc12345/src/main.js',
      }],
      viewports: [{ name: 'desktop', rendered: true, failures: [] }],
      routes: [{
        url: 'https://example.test/preview/abc12345/',
        ok: true,
        directReload: false,
      }],
      routesTruncated: false,
      interactionTargets: 0,
      interactions: [],
    });

    expect(summary.ok).toBe(false);
    expect(summary.errors).toEqual(expect.arrayContaining([
      expect.stringContaining('ERR_ABORTED'),
      expect.stringContaining('reload failed'),
    ]));
  });

  it('does not invent an interaction when the page exposes no safe target', () => {
    expect(summarizeGuiEvidence({
      pageErrors: [],
      consoleErrors: [],
      badResponses: [],
      failedRequests: [],
      viewports: [{ name: 'desktop', rendered: true, failures: [] }],
      routes: [{ url: 'https://example.test/', ok: true, directReload: true }],
      routesTruncated: false,
      interactionTargets: 0,
      interactions: [],
    })).toMatchObject({ ok: true, errors: [] });
  });

  it('keeps interaction targets stable when an earlier click mutates the button list', async () => {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(`
        <button id="menu">Menu</button>
        <button id="details">Details</button>
        <script>
          document.querySelector('#menu').addEventListener('click', () => {
            document.querySelector('#menu').remove();
            document.querySelector('#details').remove();
          });
        </script>
      `);
      await expect(exerciseInteractions(page, 'dashboard')).resolves.toMatchObject({
        actions: ['button:Menu'],
        availableTargets: 2,
      });
    } finally {
      await browser.close();
    }
  });

  it('allows one controlled retry only for isolated preview asset 5xx failures', () => {
    const base = {
      ok: false,
      url: 'https://dev.codebase.design/preview/abc12345/',
      pageErrors: [],
      seriousConsoleErrors: ['Failed to load resource: the server responded with a status of 504'],
      seriousConsoleWarnings: [],
      failedRequests: [],
      viewports: [{ rendered: true }],
      routes: [{ ok: true, directReload: true }],
      backForward: { ok: true },
      badResponses: [{
        status: 504,
        resourceType: 'script',
        url: 'https://dev.codebase.design/_next/static/chunks/app/layout.js',
      }],
    };

    expect(isTransientGuiPreviewFailure(base)).toBe(true);
    expect(isTransientGuiPreviewFailure({
      ...base,
      viewports: [
        {
          rendered: false,
          failures: [
            'no substantial visible text or canvas',
            'screenshot is visually near-uniform',
          ],
        },
      ],
    })).toBe(true);
    expect(isTransientGuiPreviewFailure({
      ...base,
      viewports: [{
        rendered: false,
        failures: ['horizontal overflow 977px/768px'],
      }],
    })).toBe(false);
    expect(isTransientGuiPreviewFailure({
      ...base,
      viewports: [{
        rendered: false,
        failures: ['broken images: /hero.png'],
      }],
    })).toBe(false);
    expect(isTransientGuiPreviewFailure({
      ...base,
      seriousConsoleErrors: [
        ...base.seriousConsoleErrors,
        "Refused to execute script from 'https://dev.codebase.design/_next/static/chunks/app/layout.js' because its MIME type ('text/html') is not executable, and strict MIME type checking is enabled.",
      ],
    })).toBe(true);
    expect(isTransientGuiPreviewFailure({
      ...base,
      seriousConsoleErrors: [
        ...base.seriousConsoleErrors,
        "Refused to execute script from 'https://dev.codebase.design/app.js' because its MIME type ('text/html') is not executable.",
      ],
    })).toBe(false);
    expect(isTransientGuiPreviewFailure({
      ...base,
      pageErrors: ['ReferenceError: broken'],
    })).toBe(false);
    expect(isTransientGuiPreviewFailure({
      ...base,
      badResponses: [{
        status: 504,
        resourceType: 'document',
        url: base.url,
      }],
    })).toBe(false);
  });
});
