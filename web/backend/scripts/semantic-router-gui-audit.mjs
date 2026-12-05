import crypto from 'node:crypto';
import path from 'node:path';
import { promises as fs } from 'node:fs';

const VIEWPORTS = Object.freeze([
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 390, height: 844 },
]);

const IGNORED_CONSOLE_PATTERNS = [
  /Download the React DevTools/i,
  /\/webpack-hmr/i,
  /\[vite\].*(?:websocket|server connection|failed to connect)/i,
];
const ACTIONABLE_CONSOLE_WARNING_PATTERNS = [
  /Encountered two children with the same key/i,
  /Each child in a list should have a unique ["']key["'] prop/i,
];

const SAFE_BUTTON_PATTERN = /\b(menu|details?|faq|filter|tab|toggle|monthly|annual|open|view|pause|restart|acknowledge|resolve|previous|next)\b/i;
const IGNORED_RESOURCE_PATTERN = /(?:\/favicon\.(?:ico|png|svg)|\.map(?:$|\?)|\/cdn-cgi\/rum(?:$|\?))/i;

export function previewNamespace(url) {
  const parsed = new URL(url);
  const match = parsed.pathname.match(/^(\/preview\/[^/]+\/)/);
  if (!match) throw new Error(`Preview URL is not namespaced: ${url}`);
  return `${parsed.origin}${match[1]}`;
}

export function isInsidePreviewNamespace(value, rootUrl) {
  try {
    const namespace = new URL(previewNamespace(rootUrl));
    const current = new URL(value);
    return current.origin === namespace.origin
      && (
        current.pathname === namespace.pathname.slice(0, -1)
        || current.pathname.startsWith(namespace.pathname)
      );
  } catch {
    return false;
  }
}

export function normalizeCollectedRoutes(urls, rootUrl, maxRoutes = 40) {
  const root = new URL(rootUrl);
  const namespace = previewNamespace(rootUrl);
  const namespaceUrl = new URL(namespace);
  const routes = [];
  for (const value of [rootUrl, ...urls]) {
    let parsed;
    try {
      const raw = String(value || '').trim();
      if (raw === '#') continue;
      if (/^(?:mailto:|tel:|javascript:)/i.test(raw)) continue;
      if (raw.startsWith('/preview/') && !raw.startsWith(namespaceUrl.pathname)) continue;
      if (raw.startsWith('/') && !raw.startsWith(namespaceUrl.pathname)) {
        if (/^\/(?:api|app-api|_next|cdn-cgi)(?:\/|$)/.test(raw)) continue;
        parsed = new URL(raw.replace(/^\//, ''), namespace);
      } else {
        parsed = new URL(raw, rootUrl);
      }
    } catch {
      continue;
    }
    parsed.username = '';
    parsed.password = '';
    if (!['http:', 'https:'].includes(parsed.protocol)) continue;
    if (parsed.origin !== root.origin || !parsed.href.startsWith(namespace)) continue;
    if (/\.(?:zip|pdf|png|jpe?g|gif|webp|svg|mp4|mp3)(?:$|\?)/i.test(parsed.pathname)) continue;
    const normalized = parsed.href;
    if (!routes.includes(normalized)) routes.push(normalized);
  }
  return {
    routes: routes.slice(0, maxRoutes),
    total: routes.length,
    truncated: routes.length > maxRoutes,
  };
}

export function summarizeGuiEvidence(evidence) {
  const namespace = evidence.url ? previewNamespace(evidence.url) : null;
  const previewOrigin = namespace ? new URL(namespace).origin : null;
  const completedRouteCoverage = Number(evidence.httpStatus) >= 200
    && Number(evidence.httpStatus) < 400
    && (evidence.routes || []).length > 0
    && (evidence.routes || []).every((entry) => entry.ok && entry.directReload !== false);
  const expectedSignedOutResponses = (evidence.badResponses || [])
    .filter((entry) => isExpectedSignedOutAuthProbe(entry, namespace));
  const badResponses = (evidence.badResponses || [])
    .filter((entry) => !IGNORED_RESOURCE_PATTERN.test(entry.url))
    .filter((entry) => !isExpectedSignedOutAuthProbe(entry, namespace));
  const recoveredAborts = new Set(evidence.recoveredNavigationAborts || []);
  const failedRequests = (evidence.failedRequests || [])
    .filter((entry) => !IGNORED_RESOURCE_PATTERN.test(entry.url))
    .filter((entry) => !(
      completedRouteCoverage
      && isExpectedSignedOutAuthAbort(entry, namespace)
    ))
    .filter((entry) => {
      if (entry.resourceType === 'document' || !/net::ERR_ABORTED/i.test(entry.error)) return true;
      if (!previewOrigin || !completedRouteCoverage) return true;
      try {
        const parsed = new URL(entry.url);
        if (parsed.origin !== previewOrigin) return true;
        const namespacePath = new URL(namespace).pathname;
        const previewAsset = parsed.pathname.startsWith(namespacePath)
          && ['script', 'stylesheet'].includes(entry.resourceType);
        const nextAsset = parsed.pathname.startsWith('/_next/')
          && ['script', 'stylesheet'].includes(entry.resourceType);
        const nextFlight = entry.resourceType === 'fetch'
          && parsed.searchParams.has('_rsc')
          && (parsed.pathname.startsWith(namespacePath) || parsed.pathname.startsWith('/_next/'));
        const previewRelativePath = parsed.pathname.startsWith(namespacePath)
          ? `/${parsed.pathname.slice(namespacePath.length)}`
          : parsed.pathname;
        const nextHotUpdate = entry.resourceType === 'fetch'
          && /^\/_next\/static\/webpack\/[^/]+\.webpack\.hot-update\.json$/.test(previewRelativePath);
        return !(previewAsset || nextAsset || nextFlight || nextHotUpdate);
      } catch {
        return true;
      }
    })
    .filter((entry) => !(
      entry.resourceType === 'document'
      && /net::ERR_ABORTED/i.test(entry.error)
      && recoveredAborts.has(entry.url)
    ))
    .filter((entry) => !(
      entry.resourceType === 'document'
      && /net::ERR_ABORTED/i.test(entry.error)
      && namespace
      && entry.url.startsWith(namespace)
      && completedRouteCoverage
    ));
  const knownRumNoise = [...(evidence.badResponses || []), ...(evidence.failedRequests || [])]
    .some((entry) => /\/cdn-cgi\/rum(?:$|\?)/i.test(entry.url));
  const seriousConsoleErrors = (evidence.consoleErrors || [])
    .filter((entry) => !IGNORED_CONSOLE_PATTERNS.some((pattern) => pattern.test(entry)))
    .filter((entry) => !(knownRumNoise && /^Failed to load resource:.*status of 404/i.test(entry)))
    .filter((entry) => !(
      expectedSignedOutResponses.length > 0
      && /^Failed to load resource:.*status of 401/i.test(entry)
    ));
  const seriousConsoleWarnings = (evidence.consoleWarnings || [])
    .filter((entry) => ACTIONABLE_CONSOLE_WARNING_PATTERNS.some((pattern) => pattern.test(entry)));
  const viewportFailures = (evidence.viewports || []).filter((entry) => !entry.rendered);
  const routeFailures = (evidence.routes || []).filter((entry) => !entry.ok || entry.directReload === false);
  const backForwardFailure = evidence.backForward && !evidence.backForward.ok;
  const errors = [
    ...(evidence.pageErrors || []).map((message) => `page: ${message}`),
    ...(evidence.hydrationErrors || []).map((message) => `hydration: ${message}`),
    ...seriousConsoleErrors.map((message) => `console: ${message}`),
    ...seriousConsoleWarnings.map((message) => `console: ${message}`),
    ...badResponses.map((entry) => `response: ${entry.status} ${entry.url}`),
    ...failedRequests.map((entry) => `request: ${entry.error} ${entry.url}`),
    ...viewportFailures.map((entry) => `viewport: ${entry.name} ${entry.failures.join('; ')}`),
    ...routeFailures.map((entry) => `route: ${entry.status || 'failed'} ${entry.url}${entry.directReload === false ? ' (reload failed)' : ''}`),
    ...(backForwardFailure ? ['routes: browser back/forward did not preserve route identity'] : []),
    ...(evidence.routesTruncated ? ['routes: collected route set exceeded the audited limit'] : []),
    ...(evidence.namespaceEscapes || []).map((entry) => (
      `namespace: escaped generated preview to ${entry.finalUrl}`
    )),
    ...((evidence.interactionTargets || 0) > 0 && (evidence.interactions?.length || 0) === 0
      ? ['interactions: safe targets were present but none could be exercised']
      : []),
    ...(evidence.interactionSettlement?.settled === false
      ? [evidence.interactionSettlement.pending.length > 0
          ? `interactions: pending UI did not settle (${evidence.interactionSettlement.pending.join(', ')})`
          : 'interactions: action produced no settled state transition']
      : []),
  ];
  return {
    ok: errors.length === 0,
    errors,
    seriousConsoleErrors,
    seriousConsoleWarnings,
    badResponses,
    failedRequests,
  };
}

export function isExpectedSignedOutAuthProbe(entry, namespace) {
  if (Number(entry?.status) !== 401 || entry?.resourceType !== 'fetch' || !namespace) return false;
  try {
    const expected = new URL(namespace);
    const response = new URL(entry.url);
    return response.origin === expected.origin
      && response.pathname === `${expected.pathname.replace(/\/$/, '')}/api/auth/me`;
  } catch {
    return false;
  }
}

export function isExpectedSignedOutAuthAbort(entry, namespace) {
  if (
    entry?.resourceType !== 'fetch'
    || !/net::ERR_ABORTED/i.test(String(entry?.error || ''))
    || !namespace
  ) return false;
  try {
    const expected = new URL(namespace);
    const request = new URL(entry.url);
    return request.origin === expected.origin
      && request.pathname === `${expected.pathname.replace(/\/$/, '')}/api/auth/me`;
  } catch {
    return false;
  }
}

export async function auditGuiPreview({
  url,
  caseId,
  category,
  artifactDir,
  timeoutMs = 30_000,
  maxRoutes = 40,
  primaryActionLabel = '',
  primaryActionRequiresDialog = false,
}) {
  const { chromium } = await import('playwright');
  const sharp = (await import('sharp')).default;
  const screenshotDir = path.join(artifactDir, 'screenshots', caseId);
  await fs.mkdir(screenshotDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: VIEWPORTS[0] });
  const page = await context.newPage();
  const { installSsrfGuard } = await import('../lib/previewCapture.js');
  await installSsrfGuard(page);
  const evidence = {
    auditedAt: new Date().toISOString(),
    url,
    httpStatus: null,
    pageErrors: [],
    consoleErrors: [],
    consoleWarnings: [],
    badResponses: [],
    failedRequests: [],
    recoveredNavigationAborts: [],
    viewports: [],
    routes: [],
    routesTruncated: false,
    interactions: [],
    interactionTargets: 0,
    interactionSettlement: null,
    viewportInteractions: [],
    hydrationErrors: [],
    backForward: null,
    namespaceEscapes: [],
  };

  page.on('pageerror', (error) => evidence.pageErrors.push(error?.message || String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') evidence.consoleErrors.push(message.text());
    if (message.type() === 'warning') evidence.consoleWarnings.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() < 400) return;
    evidence.badResponses.push({
      status: response.status(),
      resourceType: response.request().resourceType(),
      url: response.url(),
    });
  });
  page.on('requestfailed', (request) => {
    evidence.failedRequests.push({
      error: request.failure()?.errorText || 'request failed',
      resourceType: request.resourceType(),
      url: request.url(),
    });
  });

  try {
    const response = await navigate(page, url, timeoutMs, evidence);
    evidence.httpStatus = response?.status() ?? null;
    if (!response?.ok()) {
      evidence.routes.push({ url, status: response?.status() ?? null, ok: false, directReload: false });
      return { ...evidence, ...summarizeGuiEvidence(evidence) };
    }
    await settle(page, timeoutMs);
    evidence.initialFinalUrl = page.url();
    if (!isInsidePreviewNamespace(evidence.initialFinalUrl, url)) {
      evidence.namespaceEscapes.push({
        expectedNamespace: previewNamespace(url),
        finalUrl: evidence.initialFinalUrl,
      });
      return { ...evidence, ...summarizeGuiEvidence(evidence) };
    }

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      if (category === 'game') {
        const viewportResponse = await navigate(page, url, timeoutMs, evidence);
        if (!viewportResponse?.ok()) {
          evidence.viewports.push({
            ...viewport,
            failures: [`viewport reload failed with HTTP ${viewportResponse?.status() ?? 'unknown'}`],
            rendered: false,
          });
          continue;
        }
        await settle(page, timeoutMs);
        const viewportCanvas = page.locator('canvas:visible').first();
        if (await viewportCanvas.count()) {
          await viewportCanvas.click({ position: { x: 40, y: 40 } }).catch(() => {});
          await page.keyboard.press('Space').catch(() => {});
          await page.waitForTimeout(500);
        }
      } else {
        if (primaryActionLabel) {
          const viewportResponse = await navigate(page, url, timeoutMs, evidence);
          if (!viewportResponse?.ok()) {
            evidence.viewports.push({
              ...viewport,
              failures: [`viewport interaction reload failed with HTTP ${viewportResponse?.status() ?? 'unknown'}`],
              rendered: false,
            });
            continue;
          }
          await settle(page, timeoutMs);
          const interaction = await exerciseNamedInteraction(page, primaryActionLabel, {
            requireDialog: primaryActionRequiresDialog,
            timeoutMs: Math.min(timeoutMs, 5_000),
          }).catch((error) => ({
            action: `button:${primaryActionLabel}`,
            availableTargets: 0,
            settled: false,
            dialogVisible: false,
            error: error?.message || String(error),
          }));
          evidence.viewportInteractions.push({ viewport: viewport.name, ...interaction });
        }
        await page.waitForTimeout(250);
      }
      const facts = await collectViewportFacts(page);
      const screenshotPath = path.join(screenshotDir, `${viewport.name}.png`);
      const screenshot = await page.screenshot({ path: screenshotPath, fullPage: false });
      const stats = await sharp(screenshot).stats();
      const channelDeviation = stats.channels
        .slice(0, 3)
        .reduce((sum, channel) => sum + Number(channel.stdev || 0), 0);
      const failures = [];
      if (facts.horizontalOverflow) failures.push(`horizontal overflow ${facts.scrollWidth}px/${facts.clientWidth}px`);
      if (facts.clippedControls.length > 0) failures.push(`clipped controls: ${facts.clippedControls.slice(0, 4).join(', ')}`);
      if (facts.brokenImages.length > 0) failures.push(`broken images: ${facts.brokenImages.slice(0, 4).join(', ')}`);
      if (facts.visibleTextLength < 40 && facts.canvasCount === 0) failures.push('no substantial visible text or canvas');
      if (facts.bodyWidth < viewport.width * 0.5 || facts.bodyHeight < viewport.height * 0.4) failures.push('rendered surface is too small');
      if (channelDeviation < 2 && facts.visibleTextLength < 120) failures.push('screenshot is visually near-uniform');
      const viewportInteraction = evidence.viewportInteractions.find((entry) => entry.viewport === viewport.name);
      if (primaryActionLabel && viewportInteraction?.settled !== true) {
        failures.push(`primary action did not transition${viewportInteraction?.error ? `: ${viewportInteraction.error}` : ''}`);
      }
      if (primaryActionRequiresDialog && viewportInteraction?.dialogVisible !== true) {
        failures.push('primary action did not open a visible dialog');
      }
      evidence.viewports.push({
        ...viewport,
        ...facts,
        screenshot: path.relative(artifactDir, screenshotPath),
        screenshotSha256: crypto.createHash('sha256').update(screenshot).digest('hex'),
        channelDeviation,
        failures,
        rendered: failures.length === 0,
        interaction: viewportInteraction || null,
      });
    }

    if (primaryActionLabel) {
      evidence.interactions = evidence.viewportInteractions.map((entry) => entry.action);
      evidence.interactionTargets = evidence.viewportInteractions.filter((entry) => entry.availableTargets > 0).length;
      evidence.interactionSettlement = {
        settled: evidence.viewportInteractions.length === VIEWPORTS.length
          && evidence.viewportInteractions.every((entry) => entry.settled),
        pending: evidence.viewportInteractions
          .filter((entry) => !entry.settled)
          .map((entry) => entry.viewport),
      };
    }

    await page.setViewportSize(VIEWPORTS[0]);
    await navigate(page, url, timeoutMs, evidence);
    await settle(page, timeoutMs);
    const collected = normalizeCollectedRoutes(await page.locator('a[href]').evaluateAll((links) => (
      links.map((link) => link.getAttribute('href'))
    )), url, maxRoutes);
    evidence.routesTruncated = collected.truncated;

    for (const routeUrl of collected.routes) {
      const routeResponse = await navigate(page, routeUrl, timeoutMs, evidence);
      await settle(page, timeoutMs);
      const current = page.url();
      if (!isInsidePreviewNamespace(current, url)) {
        evidence.namespaceEscapes.push({
          expectedNamespace: previewNamespace(url),
          finalUrl: current,
        });
      }
      const hashOnly = Boolean(new URL(routeUrl).hash)
        && stripHash(current) === stripHash(routeUrl);
      const routeFacts = await collectViewportFacts(page);
      evidence.routes.push({
        url: routeUrl,
        finalUrl: current,
        status: routeResponse?.status() ?? (hashOnly ? 200 : null),
        ok: (routeResponse?.ok() || hashOnly)
          && (routeFacts.visibleTextLength >= 40 || routeFacts.canvasCount > 0),
        directReload: false,
      });
      const reloadResponse = await reload(page, timeoutMs, evidence);
      await settle(page, timeoutMs);
      const reloadFacts = await collectViewportFacts(page);
      evidence.routes.at(-1).directReload = reloadResponse?.ok() === true
        && (reloadFacts.visibleTextLength >= 40 || reloadFacts.canvasCount > 0);
    }

    const historyRoutes = selectHistoryAuditRoutes(evidence.routes);
    if (historyRoutes.length > 1) {
      await navigate(page, historyRoutes[0].finalUrl || historyRoutes[0].url, timeoutMs, evidence);
      await settle(page, timeoutMs);
      await navigate(page, historyRoutes[1].finalUrl || historyRoutes[1].url, timeoutMs, evidence);
      await settle(page, timeoutMs);
      await navigateHistory(page, 'back', timeoutMs, evidence);
      await settle(page, timeoutMs);
      const backUrl = page.url();
      await navigateHistory(page, 'forward', timeoutMs, evidence);
      await settle(page, timeoutMs);
      evidence.backForward = summarizeBackForwardNavigation({
        backUrl,
        forwardUrl: page.url(),
        firstRoute: historyRoutes[0],
        secondRoute: historyRoutes[1],
      });
    } else {
      evidence.backForward = {
        ok: true,
        skipped: true,
        reason: 'fewer than two stable non-redirected routes',
      };
    }

    await navigate(page, url, timeoutMs, evidence);
    await settle(page, timeoutMs);
    evidence.hydrationErrors.push(...await collectClientHydrationErrors(page, url));
    if (!primaryActionLabel) {
      const preInteractionState = await captureInteractionState(page);
      const interactionResult = await exerciseInteractions(page, category);
      evidence.interactions.push(...interactionResult.actions);
      evidence.interactionTargets = interactionResult.availableTargets;
      evidence.interactionSettlement = interactionResult.actions.length > 0
        ? await waitForInteractionToSettle(page, Math.min(timeoutMs, 5_000), {
            before: preInteractionState,
            requireTransition: interactionResult.requiresTransition,
          })
        : { settled: true, pending: [] };
    }
    if (!isInsidePreviewNamespace(page.url(), url)) {
      evidence.namespaceEscapes.push({
        expectedNamespace: previewNamespace(url),
        finalUrl: page.url(),
      });
    }
    const interactionScreenshot = path.join(screenshotDir, 'after-interaction.png');
    const interactionPng = await page.screenshot({ path: interactionScreenshot, fullPage: false });
    evidence.interactionScreenshot = path.relative(artifactDir, interactionScreenshot);
    evidence.interactionScreenshotSha256 = crypto.createHash('sha256').update(interactionPng).digest('hex');

    const summary = summarizeGuiEvidence(evidence);
    return { ...evidence, ...summary };
  } catch (error) {
    evidence.pageErrors.push(error?.message || String(error));
    return { ...evidence, ...summarizeGuiEvidence(evidence) };
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

async function settle(page, timeoutMs) {
  await page.waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 5_000) }).catch(() => {});
  await page.waitForFunction(() => {
    const text = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
    const canvas = Array.from(document.querySelectorAll('canvas')).some((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2;
    });
    return text.length >= 40 || canvas;
  }, undefined, { timeout: Math.min(timeoutMs, 8_000) }).catch(() => {});
  await waitForLoadingUiToSettle(page, Math.min(timeoutMs, 3_000));
  await page.waitForTimeout(250);
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
  }).catch(() => {});
}

export async function waitForLoadingUiToSettle(page, timeoutMs = 3_000) {
  await page.waitForFunction(() => {
    const loadingElements = Array.from(document.querySelectorAll(
      '[aria-busy="true"], [role="progressbar"], .animate-pulse, [class*="skeleton" i]',
    )).filter((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width > 1
        && rect.height > 1;
    });
    return loadingElements.length < 2;
  }, undefined, { timeout: timeoutMs, polling: 50 }).catch(() => {});
}

export async function captureInteractionState(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width > 1
        && rect.height > 1;
    };
    const controls = Array.from(document.querySelectorAll(
      'button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="switch"]',
    ))
      .filter(visible)
      .slice(0, 80)
      .map((element) => ({
        tag: element.tagName,
        type: element.getAttribute('type') || '',
        value: 'value' in element ? String(element.value || '') : '',
        checked: 'checked' in element ? Boolean(element.checked) : null,
        expanded: element.getAttribute('aria-expanded'),
        pressed: element.getAttribute('aria-pressed'),
        selected: element.getAttribute('aria-selected'),
        state: element.getAttribute('data-state'),
      }));
    const state = {
      url: location.href,
      text: (document.body?.innerText || '').replace(/\s+/g, ' ').trim(),
      dialogs: Array.from(document.querySelectorAll('[role="dialog"], dialog[open]'))
        .filter(visible)
        .map((element) => (element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240)),
      controls,
    };
    return { ...state, signature: JSON.stringify(state) };
  });
}

export async function exerciseNamedInteraction(
  page,
  label,
  { requireDialog = false, timeoutMs = 5_000 } = {},
) {
  const button = page.getByRole('button', { name: label, exact: true }).first();
  await button.waitFor({ state: 'visible', timeout: timeoutMs });
  const before = await captureInteractionState(page);
  await button.click({ timeout: timeoutMs });
  let dialogVisible = false;
  if (requireDialog) {
    await page.locator('[role="dialog"]:visible, dialog[open]:visible').first()
      .waitFor({ state: 'visible', timeout: timeoutMs });
    dialogVisible = true;
  }
  const settlement = await waitForInteractionToSettle(page, timeoutMs, {
    before,
    requireTransition: true,
  });
  return {
    action: `button:${label}`,
    availableTargets: 1,
    settled: settlement.settled,
    dialogVisible,
    pending: settlement.pending,
  };
}

/**
 * A Next document can look complete from server HTML while its client bundle
 * failed to hydrate. Visible controls without any React-owned control are not
 * an interactive application and must not pass the GUI gate.
 */
export async function collectClientHydrationErrors(page, routeUrl) {
  return page.evaluate((url) => {
    const isNext = Array.from(document.querySelectorAll('script[src]')).some((script) => (
      String(script.getAttribute('src') || '').includes('/_next/static/')
    ));
    if (!isNext) return [];

    const controls = Array.from(document.querySelectorAll(
      'button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"]',
    )).filter((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width > 1
        && rect.height > 1;
    });
    if (controls.length === 0) return [];

    const hydrated = controls.some((element) => (
      Object.getOwnPropertyNames(element).some((name) => (
        name.startsWith('__reactFiber$') || name.startsWith('__reactProps$')
      ))
    ));
    return hydrated
      ? []
      : [`Next client hydration is missing at ${url}: visible controls rendered, but React attached no event handlers.`];
  }, routeUrl).catch((error) => [
    `hydration audit failed at ${routeUrl}: ${error?.message || String(error)}`,
  ]);
}

export async function waitForInteractionToSettle(
  page,
  timeoutMs = 5_000,
  { before = null, requireTransition = false } = {},
) {
  const pendingUi = async () => page.evaluate(() => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) > 0
        && rect.width > 1
        && rect.height > 1;
    };
    const pendingLabel = /\b(?:signing in|loading|saving|submitting|processing|updating|creating|sending|please wait)\b/i;
    return Array.from(document.querySelectorAll(
      '[aria-busy="true"], [role="progressbar"], .animate-pulse, [class*="skeleton" i], button, input[type="submit"], [role="button"]',
    ))
      .filter(visible)
      .filter((element) => (
        element.getAttribute('aria-busy') === 'true'
        || pendingLabel.test([
          element.getAttribute('aria-label') || '',
          element instanceof HTMLInputElement ? element.value : '',
          element.textContent || '',
        ].join(' '))
      ))
      .map((element) => (
        element.getAttribute('aria-label')
        || (element instanceof HTMLInputElement ? element.value : '')
        || element.textContent
        || element.tagName
      ).trim().replace(/\s+/g, ' ').slice(0, 80));
  });

  try {
    await page.waitForFunction(({ previous, transitionRequired }) => {
      const visible = (element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== 'none'
          && style.visibility !== 'hidden'
          && Number(style.opacity) > 0
          && rect.width > 1
          && rect.height > 1;
      };
      const pendingLabel = /\b(?:signing in|loading|saving|submitting|processing|updating|creating|sending|please wait)\b/i;
      const pending = Array.from(document.querySelectorAll(
        '[aria-busy="true"], [role="progressbar"], .animate-pulse, [class*="skeleton" i], button, input[type="submit"], [role="button"]',
      )).some((element) => visible(element) && (
        element.getAttribute('aria-busy') === 'true'
        || element.getAttribute('role') === 'progressbar'
        || element.classList.contains('animate-pulse')
        || /skeleton/i.test(element.className || '')
        || pendingLabel.test([
          element.getAttribute('aria-label') || '',
          element instanceof HTMLInputElement ? element.value : '',
          element.textContent || '',
        ].join(' '))
      ));
      if (pending) return false;
      if (!transitionRequired || !previous) return true;
      const controls = Array.from(document.querySelectorAll(
        'button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="switch"]',
      ))
        .filter(visible)
        .slice(0, 80)
        .map((element) => ({
          tag: element.tagName,
          type: element.getAttribute('type') || '',
          value: 'value' in element ? String(element.value || '') : '',
          checked: 'checked' in element ? Boolean(element.checked) : null,
          expanded: element.getAttribute('aria-expanded'),
          pressed: element.getAttribute('aria-pressed'),
          selected: element.getAttribute('aria-selected'),
          state: element.getAttribute('data-state'),
        }));
      const state = {
        url: location.href,
        text: (document.body?.innerText || '').replace(/\s+/g, ' ').trim(),
        dialogs: Array.from(document.querySelectorAll('[role="dialog"], dialog[open]'))
          .filter(visible)
          .map((element) => (element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 240)),
        controls,
      };
      return previous.signature
        ? JSON.stringify(state) !== previous.signature
        : location.href !== previous.url || state.text !== previous.text;
    }, { previous: before, transitionRequired: requireTransition }, {
      timeout: timeoutMs,
      polling: 50,
    });
  } catch {
    const [pending, current] = await Promise.all([
      pendingUi().catch(() => ['unknown pending interaction']),
      captureInteractionState(page).catch(() => null),
    ]);
    const transitioned = !requireTransition
      || !before
      || (current && (current.url !== before.url || current.text !== before.text));
    if (pending.length === 0 && transitioned) {
      return { settled: true, pending: [] };
    }
    return { settled: false, pending };
  }
  await page.waitForTimeout(250);
  return { settled: true, pending: [] };
}

async function navigate(page, url, timeoutMs, evidence) {
  try {
    return await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  } catch (error) {
    if (!/net::ERR_ABORTED/i.test(error?.message || '')) throw error;
    evidence.recoveredNavigationAborts = evidence.recoveredNavigationAborts || [];
    evidence.recoveredNavigationAborts.push(url);
    await page.waitForTimeout(250);
    return page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  }
}

async function reload(page, timeoutMs, evidence) {
  try {
    return await page.reload({ waitUntil: 'domcontentloaded', timeout: timeoutMs });
  } catch (error) {
    if (!/net::ERR_ABORTED/i.test(error?.message || '')) throw error;
    evidence.recoveredNavigationAborts = evidence.recoveredNavigationAborts || [];
    evidence.recoveredNavigationAborts.push(page.url());
    await page.waitForTimeout(250);
    return page.reload({ waitUntil: 'domcontentloaded', timeout: timeoutMs });
  }
}

async function navigateHistory(page, direction, timeoutMs, evidence) {
  const method = direction === 'back' ? 'goBack' : 'goForward';
  try {
    return await page[method]({ waitUntil: 'domcontentloaded', timeout: timeoutMs });
  } catch (error) {
    if (!/net::ERR_ABORTED/i.test(error?.message || '')) throw error;
    evidence.recoveredNavigationAborts = evidence.recoveredNavigationAborts || [];
    evidence.recoveredNavigationAborts.push(page.url());
    await page.waitForTimeout(250);
    return null;
  }
}

export async function collectViewportFacts(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      const visibleWidth = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
      return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0
        && rect.width > 1 && rect.height > 1
        && visibleWidth >= Math.min(16, rect.width * 0.1);
    };
    const root = document.documentElement;
    const body = document.body;
    const scrollWidth = Math.max(root.scrollWidth, body?.scrollWidth || 0);
    const clientWidth = root.clientWidth;
    const overflowPx = Math.max(0, scrollWidth - clientWidth);
    const visibleText = Array.from(body?.querySelectorAll('h1,h2,h3,p,li,button,a,label,td,th') || [])
      .filter(visible)
      .map((element) => element.textContent || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const clippedControls = Array.from(body?.querySelectorAll('button,a[href],input,select,textarea,[role="button"],[role="tab"]') || [])
      .filter(visible)
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) return false;
        return rect.left < -2 || rect.right > innerWidth + 2;
      })
      .map((element) => (element.getAttribute('aria-label') || element.textContent || element.tagName).trim().slice(0, 80));
    const brokenImages = Array.from(body?.querySelectorAll('img') || [])
      .filter(visible)
      .filter((image) => !image.complete || image.naturalWidth === 0)
      .map((image) => image.currentSrc || image.src || image.alt || 'image');
    const canvases = Array.from(body?.querySelectorAll('canvas') || []).filter(visible);
    const bodyRect = body?.getBoundingClientRect();
    return {
      title: document.title,
      visibleTextLength: visibleText.length,
      visibleTextSample: visibleText.slice(0, 240),
      headingCount: Array.from(body?.querySelectorAll('h1,h2,h3') || []).filter(visible).length,
      buttonCount: Array.from(body?.querySelectorAll('button,[role="button"]') || []).filter(visible).length,
      linkCount: Array.from(body?.querySelectorAll('a[href]') || []).filter(visible).length,
      imageCount: Array.from(body?.querySelectorAll('img,picture') || []).filter(visible).length,
      svgCount: Array.from(body?.querySelectorAll('svg') || []).filter(visible).length,
      canvasCount: canvases.length,
      canvasSizes: canvases.map((canvas) => ({
        width: canvas.width,
        height: canvas.height,
        clientWidth: canvas.clientWidth,
        clientHeight: canvas.clientHeight,
      })),
      fontsStatus: document.fonts?.status || 'unsupported',
      bodyWidth: bodyRect?.width || 0,
      bodyHeight: Math.max(bodyRect?.height || 0, body?.scrollHeight || 0),
      scrollWidth,
      clientWidth,
      overflowPx,
      horizontalOverflow: overflowPx > 4,
      clippedControls,
      brokenImages,
    };
  });
}

export async function exerciseInteractions(page, category) {
  const actions = [];
  let availableTargets = 0;
  let requiresTransition = false;
  const canvas = page.locator('canvas:visible').first();
  if (category === 'game' && await canvas.count()) {
    availableTargets = 1;
    try {
      await canvas.click({ position: { x: 40, y: 40 } });
      actions.push('canvas-click');
      await page.keyboard.press('Space');
      actions.push('keyboard-space');
      await page.keyboard.press('ArrowRight');
      actions.push('keyboard-arrow-right');
    } catch {
      // The summary fails when a visible game canvas cannot be exercised.
    }
    return { actions, availableTargets, requiresTransition };
  }

  const buttonHandles = (await page.locator(
    'button:visible, [role="tab"]:visible, [role="button"]:visible',
  ).elementHandles()).slice(0, 24);
  const buttons = [];
  for (const button of buttonHandles) {
    let label;
    try {
      label = `${await button.getAttribute('aria-label') || ''} ${await button.textContent() || ''}`.trim();
    } catch {
      continue;
    }
    if (/delete|remove|checkout|buy|purchase|pay|sign out|dev tools?/i.test(label)) continue;
    if (label) buttons.push({ button, label });
  }
  availableTargets += buttons.length;

  const prioritizedButtons = [
    ...buttons.filter(({ label }) => SAFE_BUTTON_PATTERN.test(label)),
    ...buttons.filter(({ label }) => !SAFE_BUTTON_PATTERN.test(label)),
  ];
  for (const { button, label } of prioritizedButtons) {
    try {
      await button.click({ timeout: 2_000 });
      actions.push(`button:${label.slice(0, 80)}`);
      requiresTransition = true;
      break;
    } catch {
      // Keep looking for an interaction that actually succeeds.
    }
  }

  if (actions.length === 0) {
    const search = page.locator('input[type="search"]:visible, input[placeholder*="search" i]:visible').first();
    if (await search.count()) {
      availableTargets += 1;
      try {
        await search.fill('codebase-qa');
        actions.push('search-fill');
        requiresTransition = true;
      } catch {
        // Continue to a safe link when a decorative search field is not editable.
      }
    }
  }

  if (actions.length === 0) {
    const linkHandles = (await page.locator('a[href]:visible').elementHandles()).slice(0, 24);
    for (const safeLink of linkHandles) {
      let href;
      let label;
      try {
        href = await safeLink.getAttribute('href');
        label = (await safeLink.textContent() || '').trim();
      } catch {
        continue;
      }
      if (/buy|checkout|sign out/i.test(label)) continue;
      if (href && !href.startsWith('http') && !href.startsWith('mailto:')) {
        availableTargets += 1;
        try {
          await safeLink.click({ timeout: 2_000 });
          actions.push(`link:${href}`);
          requiresTransition = true;
          break;
        } catch {
          // A failed click is not GUI evidence.
        }
      }
    }
  }
  return { actions, availableTargets, requiresTransition };
}

export function sameRouteIdentity(actualUrl, expectedUrl) {
  const normalize = (value) => {
    const parsed = new URL(value);
    const pathname = parsed.pathname.length > 1
      ? parsed.pathname.replace(/\/+$/, '')
      : parsed.pathname;
    return `${parsed.origin}${pathname}${parsed.search}${parsed.hash}`;
  };
  return normalize(actualUrl) === normalize(expectedUrl);
}

export function summarizeBackForwardNavigation({ backUrl, forwardUrl, firstRoute, secondRoute }) {
  const expectedBackUrl = firstRoute?.finalUrl || firstRoute?.url;
  const expectedForwardUrl = secondRoute?.finalUrl || secondRoute?.url;
  return {
    ok: Boolean(expectedBackUrl && expectedForwardUrl)
      && sameRouteIdentity(backUrl, expectedBackUrl)
      && sameRouteIdentity(forwardUrl, expectedForwardUrl),
    backUrl,
    forwardUrl,
    expectedBackUrl,
    expectedForwardUrl,
  };
}

export function selectHistoryAuditRoutes(routes) {
  return (routes || [])
    .filter((route) => route?.ok && route.directReload !== false)
    .filter((route) => route.finalUrl && sameRouteIdentity(route.finalUrl, route.url))
    .slice(0, 2);
}

export function isTransientGuiPreviewFailure(evidence) {
  if (!evidence || evidence.ok !== false) return false;
  if ((evidence.pageErrors || []).length > 0) return false;
  if ((evidence.seriousConsoleWarnings || []).length > 0) return false;
  const transientBlankFailures = new Set([
    'no substantial visible text or canvas',
    'screenshot is visually near-uniform',
  ]);
  if ((evidence.viewports || []).some((entry) => (
    !entry.rendered
    && (!(entry.failures || []).length
      || entry.failures.some((failure) => !transientBlankFailures.has(failure)))
  ))) return false;
  if ((evidence.routes || []).some((entry) => !entry.ok || entry.directReload === false)) return false;
  if (evidence.backForward && !evidence.backForward.ok) return false;
  if ((evidence.failedRequests || []).length > 0) return false;

  const badResponses = evidence.badResponses || [];
  if (badResponses.length === 0) return false;
  let namespace;
  try {
    namespace = previewNamespace(evidence.url);
  } catch {
    return false;
  }
  return badResponses.every((entry) => {
    if (![502, 503, 504].includes(Number(entry.status))) return false;
    if (entry.resourceType === 'document') return false;
    try {
      const parsed = new URL(entry.url);
      const expected = new URL(namespace);
      return parsed.origin === expected.origin
        && (parsed.href.startsWith(namespace) || parsed.pathname.startsWith('/_next/'));
    } catch {
      return false;
    }
  }) && (evidence.seriousConsoleErrors || []).every((message) => (
    /^Failed to load resource:/i.test(message)
    || /^Refused to execute script from .*\/_next\/.* because its MIME type \(['"]text\/html['"]\) is not executable/i.test(message)
  ));
}

function stripHash(url) {
  const parsed = new URL(url);
  parsed.hash = '';
  return parsed.href;
}
