/**
 * Browser smoke driver: launch headless Chromium against the preview, crawl
 * same-preview routes, record runtime/console/resource failures, run the
 * page, intent, and interaction audits, and bound the whole run by a deadline.
 */

import { createLogger } from '../../lib/logger.js';
import {
  demoteInteractionPhaseFindings,
  isEngineCrashFinding,
  summarizeBrowserRuntimeFindings,
} from '../qa/gates.js';
import {
  browserAuditPlan,
  collectIntentErrors,
  expectedCapabilitiesFromIntent,
} from './intent.js';
import {
  collectContrastErrors,
  collectLayoutRhythmErrors,
  collectResponsiveViewportSuite,
  DESKTOP_VIEWPORT,
} from './visualAudits.js';
import {
  collectA11yErrors,
  collectContentErrors,
  collectHydrationErrors,
  collectJsonLdErrors,
  collectLinkErrors,
  collectSeoErrors,
  collectStructureErrors,
} from './pageAudits.js';
import {
  exerciseDeliveryCoreInteraction,
  exerciseSupportedPreviewInteractions,
} from './interactions.js';

const log = createLogger('PreviewSmokeTest');


const ACTIONABLE_CONSOLE_WARNING_PATTERNS = [
  /Encountered two children with the same key/i,
  /Each child in a list should have a unique ["']key["'] prop/i,
];

const EMBEDDED_PREVIEW_VIEWPORT = { width: 1280, height: 500 };
const CALENDAR_EDGE_TIMEZONES = ['Pacific/Honolulu', 'Pacific/Kiritimati'];

function calendarDateKey(timestamp, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(timestamp);
}

export function selectDivergentCalendarTimezone(
  timestamp = Date.now(),
  serverTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
) {
  const serverDate = calendarDateKey(timestamp, serverTimeZone);
  return CALENDAR_EDGE_TIMEZONES.find(
    (timeZone) => calendarDateKey(timestamp, timeZone) !== serverDate,
  ) || 'Pacific/Honolulu';
}

function isIgnoredResource(url) {
  return /\/favicon\.(ico|svg|png)$/i.test(url)
    || /\.map(?:$|\?)/i.test(url);
}

export function isActionableBrowserConsoleMessage(type, value) {
  if (type === 'error') return true;
  if (type !== 'warning' && type !== 'warn') return false;
  const text = String(value || '').trim();
  return ACTIONABLE_CONSOLE_WARNING_PATTERNS.some((pattern) => pattern.test(text));
}

function isPlaceholderLinkHref(href) {
  const value = String(href || '').trim().toLowerCase();
  return value === ''
    || value === '#'
    || value === 'javascript:void(0)'
    || value === 'javascript:void(0);'
    || value === 'javascript:;'
    || value === 'javascript:void false';
}

/**
 * Return the only loopback port the browser may access for this preview.
 * Public preview URLs keep the capture guard's production default.
 */
export function ssrfAllowPortForPreviewUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!['127.0.0.1', 'localhost', '::1'].includes(host)) return null;
    if (parsed.port) return parsed.port;
    return parsed.protocol === 'https:' ? '443' : '80';
  } catch {
    return null;
  }
}

export function samePreviewOriginUrl(baseUrl, href) {
  if (!href) return null;
  if (/^(mailto|tel|sms|javascript):/i.test(href)) return null;
  try {
    const base = new URL(baseUrl);
    const next = new URL(href, base);
    if (next.origin !== base.origin) return null;
    const basePreview = base.pathname.match(/^\/preview\/[^/]+/);
    if (basePreview && !next.pathname.startsWith(basePreview[0])) {
      if (!String(href).startsWith('/') || String(href).startsWith('/_next/')) return null;
      next.pathname = `${basePreview[0]}${next.pathname === '/' ? '/' : next.pathname}`;
    }
    next.search = '';
    return next.toString();
  } catch {
    return null;
  }
}

export function isSameDocumentHashRoute(baseUrl, routeUrl) {
  try {
    const base = new URL(baseUrl);
    const route = new URL(routeUrl, base);
    const routeText = String(routeUrl || '');
    return route.origin === base.origin
      && route.pathname === base.pathname
      && route.search === base.search
      && routeText.includes('#');
  } catch {
    return false;
  }
}

async function collectSamePreviewRoutes(page, startUrl, maxRoutes) {
  const hrefs = await page.$$eval('a[href]', (links) => links.map((a) => a.getAttribute('href') || '')).catch(() => []);
  const seen = new Set([startUrl]);
  const routes = [startUrl];
  for (const href of hrefs) {
    if (isPlaceholderLinkHref(href)) continue;
    const url = samePreviewOriginUrl(startUrl, href);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    routes.push(url);
    if (routes.length >= maxRoutes) break;
  }
  return routes;
}

async function collectPageAuditFindings({
  page,
  routeUrl,
  expectedIntent,
  capabilities,
  audit,
  findings,
  responsive = false,
}) {
  findings.contentErrors.push(...await collectContentErrors(page, routeUrl));
  if (audit.hydration) findings.interactionErrors.push(...await collectHydrationErrors(page, routeUrl));
  if (audit.links) findings.linkErrors.push(...await collectLinkErrors(page, routeUrl));
  if (audit.intent) {
    for (const finding of await collectIntentErrors(page, routeUrl, expectedIntent, capabilities)) {
      // An engine that swallowed its exception and painted a fatal frame is
      // real breakage, not an intent nit — promote it past the advisory
      // intent bucket (audit P1d).
      if (isEngineCrashFinding(finding)) (findings.engineCrashErrors ||= []).push(finding);
      else findings.intentErrors.push(finding);
    }
  }
  if (audit.seo) findings.seoErrors.push(...await collectSeoErrors(page, routeUrl));
  if (audit.structure) findings.structureErrors.push(...await collectStructureErrors(page, routeUrl));
  if (audit.a11y) findings.a11yErrors.push(...await collectA11yErrors(page, routeUrl));
  if (audit.jsonLd) findings.jsonLdErrors.push(...await collectJsonLdErrors(page, routeUrl));
  if (audit.contrast) findings.contrastErrors.push(...await collectContrastErrors(page, routeUrl));
  if (audit.layoutRhythm) findings.layoutErrors.push(...await collectLayoutRhythmErrors(page, routeUrl));
  if (responsive) findings.layoutErrors.push(...await collectResponsiveViewportSuite(page, routeUrl));
}

function createBrowserFindings(url) {
  return {
    previewOrigin: (() => { try { return new URL(url).origin; } catch { return ''; } })(),
    pageErrors: [],
    consoleErrors: [],
    resourceErrors: [],
    routeErrors: [],
    linkErrors: [],
    contentErrors: [],
    intentErrors: [],
    seoErrors: [],
    structureErrors: [],
    a11yErrors: [],
    jsonLdErrors: [],
    contrastErrors: [],
    layoutErrors: [],
    interactionErrors: [],
    interactionWarnings: [],
  };
}

function recordPageRuntimeFindings(page, findings) {
  page.on('pageerror', (err) => {
    findings.pageErrors.push(err?.message || String(err));
  });
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (isActionableBrowserConsoleMessage(type, text)) findings.consoleErrors.push(text);
  });
  page.on('response', (response) => {
    const status = response.status();
    if (status < 400) return;
    const req = response.request();
    const resourceType = req.resourceType();
    const failedUrl = response.url();
    if (isIgnoredResource(failedUrl)) return;
    if (!['script', 'stylesheet', 'image', 'media', 'font'].includes(resourceType)) return;
    findings.resourceErrors.push(`${status} ${resourceType} ${failedUrl}`);
  });
}

async function auditCrawledRoute({
  page,
  url,
  routeUrl,
  timeoutMs,
  expectedIntent,
  capabilities,
  audit,
  findings,
  progress,
}) {
  await page.setViewportSize(DESKTOP_VIEWPORT).catch(() => {});
  // Compare against the page's current location, not the original root.
  // After crawling `/services#development`, navigating to
  // `/services#strategy` is a same-document hash change and Playwright
  // correctly returns no document response.
  const currentRouteUrl = typeof page.url === 'function' ? page.url() : url;
  const hashRoute = isSameDocumentHashRoute(currentRouteUrl, routeUrl);
  const routeResponse = hashRoute
    ? await page.evaluate((targetUrl) => {
      var targetHash = new URL(targetUrl).hash;
      var oldUrl = window.location.href;
      window.history.replaceState(null, '', targetHash);
      window.dispatchEvent(new HashChangeEvent('hashchange', {
        oldURL: oldUrl,
        newURL: window.location.href,
      }));
      return null;
    }, routeUrl)
    : await page.goto(routeUrl, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  if (!routeResponse) {
    if (hashRoute) {
      await page.waitForFunction(
        () => !document.querySelector('[aria-busy="true"]'),
        { timeout: Math.min(5_000, timeoutMs) },
      ).catch(() => {});
      await page.waitForTimeout(100);
      await collectPageAuditFindings({
        page,
        routeUrl,
        expectedIntent,
        capabilities,
        audit,
        findings,
        responsive: audit.responsiveRoutes,
      });
      progress.routesAudited += 1;
      return;
    }
    findings.routeErrors.push(`navigation failed ${routeUrl}`);
    return;
  }
  if (!routeResponse.ok()) findings.routeErrors.push(`${routeResponse.status()} document ${routeUrl}`);
  await page.waitForLoadState('networkidle', { timeout: Math.min(5_000, timeoutMs) }).catch(() => {});
  await page.waitForTimeout(250);
  await collectPageAuditFindings({
    page,
    routeUrl,
    expectedIntent,
    capabilities,
    audit,
    findings,
    responsive: audit.responsiveRoutes,
  });
  progress.routesAudited += 1;
}

/**
 * Reload the root in the embedded-preview viewport before an interaction
 * probe. Returns false (and records a route error) when the document fails.
 */
async function reloadRootForInteractionAudit(page, url, timeoutMs, findings, auditLabel) {
  await page.setViewportSize(EMBEDDED_PREVIEW_VIEWPORT).catch(() => {});
  const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
  if (!response?.ok()) {
    findings.routeErrors.push(`${response?.status() || 'failed'} document ${url} before ${auditLabel}`);
    return false;
  }
  await page.waitForLoadState('networkidle', { timeout: Math.min(5_000, timeoutMs) }).catch(() => {});
  await page.waitForTimeout(250);
  return true;
}

async function closeBrowserWithinDeadline(browser) {
  const close = browser.close().catch(() => {});
  const closedInTime = await Promise.race([
    close.then(() => true),
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 2_000);
      timer.unref?.();
    }),
  ]);
  if (!closedInTime) {
    // A hung close leaked one Chromium process per timed-out run
    // (audit T1.4c). Kill the launched process directly when the
    // driver exposes it; otherwise log so ops can see the leak.
    const proc = typeof browser.process === 'function' ? browser.process() : null;
    if (proc && typeof proc.kill === 'function') {
      try { proc.kill('SIGKILL'); } catch { /* already gone */ }
    } else {
      log.warn('Browser close timed out and no process handle was available; Chromium may leak');
    }
  }
}

async function smokePreviewInBrowserUnbounded(opts) {
  const {
    url,
    timeoutMs = 20_000,
    maxRoutes = 8,
    expectedIntent = '',
    expectedCapabilities,
    auditProfile = 'release',
    playwrightImpl,
  } = opts;
  const signal = opts.signal;
  const capabilities = Array.isArray(expectedCapabilities)
    ? expectedCapabilities
    : expectedCapabilitiesFromIntent(expectedIntent);
  const audit = browserAuditPlan(auditProfile, capabilities);
  let browser;
  let closeRequested = false;
  const requestClose = () => {
    if (!browser || closeRequested) return;
    closeRequested = true;
    // The deadline path returns before the finally below runs, so this close
    // needs the same hung-close kill or Chromium leaks.
    void closeBrowserWithinDeadline(browser);
  };
  const onAbort = () => requestClose();
  try {
    if (signal?.aborted) throw signal.reason;
    const runtime = playwrightImpl || await import('playwright');
    browser = await runtime.chromium.launch({ headless: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) {
      requestClose();
      throw signal.reason;
    }
    // Next client components are still server-rendered on their first frame.
    // Run Chromium on a different calendar day from the backend so render-time
    // local Date/locale values cannot pass QA only because both runtimes share
    // the same host timezone.
    const page = await browser.newPage({
      timezoneId: selectDivergentCalendarTimezone(),
    });
    // SSRF guard: the page renders attacker-controlled app HTML on the host, so
    // abort any request (navigation + subresources) to an internal/loopback
    // target. Skipped when an injected mock page lacks route() (unit tests).
    if (typeof page.route === 'function') {
      const { installSsrfGuard } = await import('../../lib/previewCapture.js');
      const allowPort = ssrfAllowPortForPreviewUrl(url);
      await installSsrfGuard(page, allowPort || undefined);
    }
    const progress = opts.progress || { routesAudited: 0, findings: null };
    const findings = createBrowserFindings(url);
    progress.findings = findings;

    recordPageRuntimeFindings(page, findings);

    await page.setViewportSize(DESKTOP_VIEWPORT).catch(() => {});
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    if (!response) return { ok: false, reason: 'browser-navigation-failed', evidence: 'No response returned from page.goto' };
    if (!response.ok()) return { ok: false, reason: 'browser-route-error', evidence: `${response.status()} document ${url}` };

    await page.waitForLoadState('networkidle', { timeout: Math.min(5_000, timeoutMs) }).catch(() => {});
    await page.waitForTimeout(750);
    await collectPageAuditFindings({
      page,
      routeUrl: url,
      expectedIntent,
      capabilities,
      audit,
      findings,
      responsive: audit.responsiveRoot,
    });
    progress.routesAudited += 1;

    const routes = await collectSamePreviewRoutes(page, url, maxRoutes);
    for (const routeUrl of routes.slice(1)) {
      await auditCrawledRoute({
        page,
        url,
        routeUrl,
        timeoutMs,
        expectedIntent,
        capabilities,
        audit,
        findings,
        progress,
      });
    }

    const interactionPhaseMarks = {
      pageErrors: findings.pageErrors.length,
      consoleErrors: findings.consoleErrors.length,
    };

    if (audit.coreInteraction
      && await reloadRootForInteractionAudit(page, url, timeoutMs, findings, 'core interaction audit')) {
      const coreInteraction = await exerciseDeliveryCoreInteraction(page);
      // Guessed-interaction findings are advisory (audit P1c): the probe
      // picks an arbitrary control and infers success from a DOM diff, so
      // its verdicts are wrong in both directions — a navigation race
      // failed working apps while ticking content passed dead buttons.
      findings.interactionWarnings.push(...coreInteraction.errors);
    }

    if (audit.interactions
      && await reloadRootForInteractionAudit(page, url, timeoutMs, findings, 'interaction audit')) {
      const interaction = await exerciseSupportedPreviewInteractions(page, url, {
        verifyReloadPersistence: capabilities.includes('reload-persistence'),
        verifyEditableDraftPersistence: capabilities.includes('editable-draft-persistence'),
        strictBusinessWorkflows: false,
      });
      findings.interactionWarnings.push(...interaction.errors);
      findings.interactionWarnings.push(...(interaction.warnings || []));
    }

    demoteInteractionPhaseFindings(findings, interactionPhaseMarks);
    return summarizeBrowserRuntimeFindings(findings);
  } catch (err) {
    if (signal?.aborted) throw signal.reason || err;
    return {
      ok: false,
      reason: 'browser-smoke-failed',
      evidence: err?.message || String(err),
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    if (browser && !closeRequested) {
      await closeBrowserWithinDeadline(browser);
    }
  }
}

/**
 * @param {{
 *   url: string,
 *   timeoutMs?: number,
 *   overallTimeoutMs?: number,
 *   maxRoutes?: number,
 *   expectedIntent?: string,
 *   expectedCapabilities?: string[],
 *   auditProfile?: 'delivery' | 'release',
 *   signal?: AbortSignal,
 *   playwrightImpl?: { chromium: { launch: (opts: Record<string, unknown>) => Promise<unknown> } },
 * }} opts
 * @returns {Promise<{ ok: true } | { ok: false, reason: string, evidence?: string }>}
 */
/**
 * Decide what a deadline overrun actually means (audit T1.1). A cold Next
 * dev server compiling routes on demand routinely outlives the budget, and
 * the old flat timeout hard-failed working apps. Three honest outcomes:
 * findings already collected contain a real defect → return that defect
 * (actionable evidence beats "timeout"); at least one route audited clean →
 * a partial-clean timeout the retry-exhaustion site can demote to advisory;
 * nothing audited → a plain timeout (genuinely dead preview).
 */
export function resolveSmokeTimeoutResult({
  overallTimeoutMs,
  progress = {},
  summarize = summarizeBrowserRuntimeFindings,
} = {}) {
  const message = `Browser smoke exceeded its ${overallTimeoutMs}ms overall deadline.`;
  if (progress.findings) {
    const summary = summarize(progress.findings);
    if (summary && summary.ok === false) {
      return {
        ...summary,
        evidence: `${summary.evidence || ''}\n(collected before the browser smoke deadline)`.trim(),
      };
    }
  }
  const routesAudited = Math.max(0, Number(progress.routesAudited) || 0);
  if (routesAudited >= 1) {
    return {
      ok: false,
      reason: 'browser-smoke-timeout',
      partialCleanRoutes: routesAudited,
      evidence: `${message} ${routesAudited} route(s) audited clean before the stall.`,
    };
  }
  return { ok: false, reason: 'browser-smoke-timeout', evidence: message };
}

export async function smokePreviewInBrowser(opts) {
  const overallTimeoutMs = Number.isFinite(opts.overallTimeoutMs) && opts.overallTimeoutMs > 0
    ? opts.overallTimeoutMs
    : 120_000;
  const deadline = new AbortController();
  const signal = opts.signal
    ? AbortSignal.any([opts.signal, deadline.signal])
    : deadline.signal;
  const progress = { routesAudited: 0, findings: null };
  let timer;
  const run = smokePreviewInBrowserUnbounded({ ...opts, signal, progress });
  const timeoutResult = new Promise((resolve) => {
    timer = setTimeout(() => {
      const error = new Error(`Browser smoke exceeded its ${overallTimeoutMs}ms overall deadline.`);
      error.name = 'TimeoutError';
      deadline.abort(error);
      resolve(resolveSmokeTimeoutResult({ overallTimeoutMs, progress }));
    }, overallTimeoutMs);
  });

  try {
    return await Promise.race([run, timeoutResult]);
  } finally {
    clearTimeout(timer);
  }
}

