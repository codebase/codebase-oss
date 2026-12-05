/**
 * Build-intent reading for the browser smoke: which capabilities the user
 * asked for, which audits apply, and whether the rendered page shows them.
 */
import { IGNORED_CONSOLE_ERROR_PATTERNS } from '../qa/gates.js';
import { checkOf } from '../../services/scaffoldRegistry.js';

export function previewIntentFromSession(session = {}) {
  return [
    session.originalPrompt,
    session.lastFollowUpPrompt,
    session.currentPlan,
  ]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * Capabilities the browser smoke must verify, declared by the scaffold in its
 * manifest (`check.browserSmoke`); undefined when it declares none.
 */
export function previewCapabilitiesFromSession(session = {}) {
  const capabilities = checkOf(session.scaffoldId).browserSmoke;
  return Array.isArray(capabilities) && capabilities.length > 0 ? capabilities : undefined;
}

export function browserAuditPlan(auditProfile = 'release', expectedCapabilities = []) {
  const delivery = auditProfile === 'delivery';
  const game = expectedCapabilities.includes('game');
  const reloadPersistence = expectedCapabilities.includes('reload-persistence');
  return {
    hydration: true,
    links: !delivery,
    intent: !delivery || game,
    seo: !delivery,
    structure: !delivery,
    a11y: !delivery,
    jsonLd: !delivery,
    contrast: !delivery,
    layoutRhythm: !delivery,
    responsiveRoot: true,
    responsiveRoutes: !delivery,
    coreInteraction: !game,
    interactions: !delivery || game || reloadPersistence,
  };
}

// Game intent mirrors scaffoldResolver's routing heuristic: genre words are
// unambiguous; bare "game" only counts when no page-shaped noun co-occurs.
const GAME_INTENT_GENRE_RE = /\b(platformer|side[-\s]?scroller|shmup|roguelike|tetris|pac[-\s]?man|snake\s*game|breakout|pong|flappy|asteroids|space\s+invaders|match[-\s]?3|endless\s+runner|tower\s+defen[sc]e|clicker\s+game|idle\s+game|mini[-\s]?game|arcade\s+game|browser\s+game|canvas\s+game|video\s+game|2d\s+game|puzzle\s+game|racing\s+game|memory\s+game|whack[-\s]?a[-\s]?mole|tic[-\s]?tac[-\s]?toe)\b/;
const GAME_INTENT_PAGEY_RE = /\b(landing\s*page|landing|portfolio|website|web\s*site|blog|dashboard|store|shop|studio|saas|marketing)\b/;

/** True when the build intent is a playable game. */
export function isGameIntent(intentText = '') {
  const text = String(intentText || '').toLowerCase();
  if (GAME_INTENT_GENRE_RE.test(text)) return true;
  return /\bgame\b/.test(text) && !GAME_INTENT_PAGEY_RE.test(text);
}

export function expectedCapabilitiesFromIntent(intentText = '') {
  const text = String(intentText || '').toLowerCase();
  const capabilities = new Set();

  // Games are judged as games, full stop. A canvas game renders no DOM
  // text/forms, so every page-shaped capability probe below would misread
  // it as a failed build ("snake game with score history" must never be
  // asked for a visible history table).
  if (isGameIntent(text)) {
    return ['game'];
  }

  if (/\b(input|textarea|form|editor)\b/.test(text) && /\b(validate|validation|feedback|error|instant)\b/.test(text)) {
    capabilities.add('input-validation');
  }
  if (/\b(real[-\s]?time|live|instant)\b/.test(text) && /\b(output|result|preview|transform|update|updates|updating)\b/.test(text)) {
    capabilities.add('live-output');
  }
  if (/\b(copy|clipboard|copy-to-clipboard)\b/.test(text)) {
    capabilities.add('copy');
  }
  if (/\b(history|recent operations?|recent runs?|localstorage|local storage|saved operations?)\b/.test(text)) {
    capabilities.add('history');
  }
  if (
    /\b(?:persist(?:s|ed|ence|ent)?|remember(?:s|ed)?|sav(?:e|es|ed)|surviv(?:e|es|ed))\b/.test(text)
    && /\b(?:reloads?|refresh(?:es|ed)?|reopens?|localstorage|local storage|browser restarts?)\b/.test(text)
  ) {
    capabilities.add('reload-persistence');
  }
  if (
    /\b(?:auto[-\s]?sav(?:e|es|ed|ing)|unsaved draft|draft auto[-\s]?sav(?:e|es|ed|ing))\b/.test(text)
    && /\b(?:reloads?|refresh(?:es|ed)?|reopens?|localstorage|local storage|browser restarts?)\b/.test(text)
  ) {
    capabilities.add('reload-persistence');
    capabilities.add('editable-draft-persistence');
  }
  if (/\b(dark|light|theme|system)\b/.test(text) && /\b(toggle|mode|switch|class-based)\b/.test(text)) {
    capabilities.add('theme-toggle');
  }
  if (/\b(split[-\s]?pane|split pane|pane layout|input\/output|input and output|tabbed layout|tabs?)\b/.test(text)) {
    capabilities.add('workspace-layout');
  }
  if (/\b(syntax highlighting|syntax-highlight|prism(?:\.js)?|highlighted code|typescript code|code display)\b/.test(text)) {
    capabilities.add('syntax-highlight');
  }
  if (/\b(search|lookup|query|find)\b/.test(text)) {
    capabilities.add('search');
  }
  if (/\b(filter|filters|filtering|facet|facets|category nav|category navigation|tags?)\b/.test(text)) {
    capabilities.add('filter');
  }
  if (
    /\b(dashboard|metrics?|kpis?|charts?|graphs?|insights?|reports?|reporting|revenue|gmv|conversion|engagement|trends?|statistics|stats|sales|orders|users|sessions|clicks|impressions|retention)\b/.test(text)
    || /\banalytics?\s+(app|tool|platform|dashboard|suite|workspace|search|tracker|monitor|view|views)\b/.test(text)
    || /\b(product|creator|video|content|sales|marketing)\s+analytics?\b/.test(text)
  ) {
    capabilities.add('analytics');
  }

  return [...capabilities];
}

export function summarizePreviewIntentFindings({ expectedIntent = '', expectedCapabilities, signals = {}, routeUrl = 'preview' } = {}) {
  const capabilities = Array.isArray(expectedCapabilities)
    ? expectedCapabilities
    : expectedCapabilitiesFromIntent(expectedIntent);
  const expected = new Set(capabilities);
  const errors = [];

  // Game verdict: a canvas (or engine global) must be live. Nothing else —
  // the page-shaped probes below do not apply to games.
  if (expected.has('game')) {
    if (!signals.hasCanvas && !signals.hasGameEngine) {
      errors.push(`Requested a playable game, but ${routeUrl} rendered no <canvas> and no game engine initialized.`);
    }
    return errors;
  }

  if (expected.has('input-validation') && !signals.hasInputControl) {
    errors.push(`Requested validated input experience, but ${routeUrl} has no visible input, editor, or textarea control.`);
  }
  if (expected.has('input-validation') && signals.hasInputControl && !signals.hasValidationFeedback) {
    errors.push(`Requested input validation or instant feedback, but ${routeUrl} has no visible validation, valid/invalid, error, or status feedback.`);
  }
  if (expected.has('live-output') && !signals.hasOutputSurface) {
    errors.push(`Requested real-time output, but ${routeUrl} has no visible output, result, preview, code, or transformed-content surface.`);
  }
  if (expected.has('copy') && !signals.hasCopyControl) {
    errors.push(`Requested copy-to-clipboard, but ${routeUrl} has no visible copy button or clipboard control.`);
  }
  if (expected.has('history') && !signals.hasHistorySurface) {
    errors.push(`Requested saved history or recent operations, but ${routeUrl} has no visible history, recent run, operation log, or saved item surface.`);
  }
  if (expected.has('theme-toggle') && !signals.hasThemeToggle) {
    errors.push(`Requested dark/light theme toggle, but ${routeUrl} has no visible theme, dark mode, light mode, or system-mode switch.`);
  }
  if (expected.has('workspace-layout') && !signals.hasWorkspaceLayout) {
    errors.push(`Requested split-pane or tabbed developer-tool layout, but ${routeUrl} has no visible input/output panes, separator, or tabs.`);
  }
  if (expected.has('syntax-highlight') && !signals.hasSyntaxHighlighting) {
    errors.push(`Requested syntax-highlighted code output, but ${routeUrl} has no visible code block, language class, Prism token, or syntax-highlight surface.`);
  }
  if (expected.has('search') && !signals.hasSearchControl) {
    errors.push(`Requested search experience, but ${routeUrl} has no visible search input, searchbox, or search form.`);
  }
  if (expected.has('filter') && !signals.hasFilterControl && !signals.hasSearchControl) {
    errors.push(`Requested filtering/category navigation, but ${routeUrl} has no visible filter, category, tag, select, or search control.`);
  }
  if (expected.has('analytics') && !signals.hasAnalyticsSurface) {
    errors.push(`Requested analytics/dashboard experience, but ${routeUrl} has no visible metrics, chart, table, KPI, revenue, GMV, view, or performance surface.`);
  }

  return errors;
}

/**
 * Kaplay renders caught fatal errors as a nearly solid #0000ff canvas. Keep the
 * threshold deliberately strict so normal blue-heavy games do not fail QA.
 */
export function isLikelyCanvasEngineErrorFrame(sample = {}) {
  const pureBluePixels = Number(sample.pureBluePixels);
  const totalPixels = Number(sample.totalPixels);
  if (!Number.isFinite(pureBluePixels) || !Number.isFinite(totalPixels) || totalPixels < 128) {
    return false;
  }
  return pureBluePixels / totalPixels >= 0.7;
}

export async function collectIntentErrors(page, routeUrl, expectedIntent, expectedCapabilities) {
  const capabilities = Array.isArray(expectedCapabilities)
    ? expectedCapabilities
    : expectedCapabilitiesFromIntent(expectedIntent);
  if (capabilities.length === 0) return [];

  if (capabilities.includes('game') && typeof page.on === 'function') {
    const gameErrors = (await probeGameRuntimeErrors(page))
      .map((error) => String(error || '').trim())
      .filter(Boolean);
    if (gameErrors.length > 0) {
      return [
        `Requested a playable game, but the engine threw a runtime error during load or play: ${gameErrors[0].slice(0, 1_000)}`,
      ];
    }
  }

  const signals = await collectIntentSignals(page);

  return summarizePreviewIntentFindings({
    expectedCapabilities: capabilities,
    signals,
    routeUrl,
  });
}

/**
 * Games crash on INTERACTION, not on load — the menu scene is calm and the
 * first click spawns the world (the breakout incident: a Circle collision
 * area crashed the engine only after "tap to start", and the engine's own
 * error screen renders on a canvas, so a load-time canvas check passes).
 * Poke the game before judging it and fail on runtime errors.
 */
async function probeGameRuntimeErrors(page) {
  /** @type {string[]} */
  const gameErrors = [];
  const onPageError = (err) => gameErrors.push(err?.message || String(err));
  // Same noise filter as the browser gate: a missing favicon or a dead HMR
  // socket is not an engine crash, and neither is a blank console.error().
  const onConsole = (msg) => {
    if (msg?.type?.() !== 'error') return;
    const text = String(msg.text?.() || '').trim();
    if (text && !IGNORED_CONSOLE_ERROR_PATTERNS.some((pattern) => pattern.test(text))) gameErrors.push(text);
  };
  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  try {
    const target = await page.evaluate(() => {
      // KAPLAY catches first-frame exceptions before this probe attaches
      // console listeners. Its fatal screen keeps emitting onError even
      // when the canvas is dark rather than the expected blue error frame.
      if (typeof window.kaplay === 'function' && typeof window.onError === 'function') {
        const key = Symbol.for('codebase.qa.kaplay-errors');
        if (window[key]?.observer !== window.onError) {
          const state = { observer: window.onError, errors: [] };
          window[key] = state;
          window.onError((err) => {
            const message = String(err?.stack || err?.message || err).slice(0, 2_000);
            if (state.errors.length < 3 && !state.errors.includes(message)) state.errors.push(message);
          });
        }
      }
      const c = document.querySelector('canvas');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }).catch(() => null);
    if (target && page.mouse?.click) await page.mouse.click(target.x, target.y).catch(() => {});
    if (page.keyboard?.press) await page.keyboard.press('Space').catch(() => {});
    if (typeof page.waitForTimeout === 'function') await page.waitForTimeout(1500);

    const engineErrors = await page.evaluate(() => (
      window[Symbol.for('codebase.qa.kaplay-errors')]?.errors || []
    )).catch(() => []);
    gameErrors.unshift(...engineErrors);

    // Some game engines catch runtime exceptions and paint their own fatal
    // screen instead of emitting pageerror/console events. Kaplay's fatal
    // frame is an almost solid pure-blue canvas, so inspect the rendered
    // pixels after interaction rather than accepting a healthy title screen.
    if (typeof page.locator === 'function') {
      const canvas = page.locator('canvas').first();
      const png = await canvas.screenshot({ type: 'png', timeout: 3_000 }).catch(() => null);
      if (png) {
        const { default: sharp } = await import('sharp');
        const { data, info } = await sharp(png)
          .resize(32, 32, { fit: 'fill' })
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        let pureBluePixels = 0;
        for (let offset = 0; offset < data.length; offset += info.channels) {
          if (data[offset] <= 35 && data[offset + 1] <= 70 && data[offset + 2] >= 220) {
            pureBluePixels += 1;
          }
        }
        if (isLikelyCanvasEngineErrorFrame({
          pureBluePixels,
          totalPixels: info.width * info.height,
        })) {
          gameErrors.push('canvas switched to a near-solid blue engine error frame');
        }
      }
    }
  } catch { /* the poke is best-effort — judging continues below */ }
  if (typeof page.off === 'function') {
    page.off('pageerror', onPageError);
    page.off('console', onConsole);
  }
  return gameErrors;
}

async function collectIntentSignals(page) {
  return page.evaluate(() => {
    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      var style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      var rect = el.getBoundingClientRect();
      return rect.width >= 1 && rect.height >= 1;
    }
    function textOf(el) {
      return String([
        el.getAttribute('aria-label'),
        el.getAttribute('placeholder'),
        el.getAttribute('title'),
        el.getAttribute('name'),
        el.id,
        el.textContent,
      ].filter(Boolean).join(' ')).toLowerCase();
    }
    function anyVisible(selector, predicate) {
      return Array.from(document.querySelectorAll(selector)).some(function(el) {
        return visible(el) && (!predicate || predicate(el));
      });
    }
    var bodyText = String(document.body ? document.body.innerText || '' : '').toLowerCase();
    var hasInputControl = anyVisible('input, textarea, [contenteditable="true"], [role="textbox"], [role="searchbox"]');
    var hasValidationFeedback = /\b(valid|invalid|validation|error|errors|warning|success|passed|failed|feedback)\b/.test(bodyText)
      || anyVisible('[role="alert"], [aria-live], [aria-invalid="true"]');
    var hasOutputSurface = /\b(output|result|results|preview|formatted|transformed|generated)\b/.test(bodyText)
      || anyVisible('output, pre, code, [aria-label*="output" i], [aria-label*="result" i], [class*="output" i], [class*="result" i]');
    var hasCopyControl = anyVisible('button, a, [role="button"]', function(el) {
      return /\b(copy|clipboard|copied)\b/.test(textOf(el));
    });
    var hasHistorySurface = /\b(history|recent|operations?|runs?|saved)\b/.test(bodyText)
      || anyVisible('[aria-label*="history" i], [class*="history" i], [data-testid*="history" i]');
    var hasThemeToggle = anyVisible('button, input, [role="switch"], [role="button"]', function(el) {
      var type = String(el.getAttribute('type') || '').toLowerCase();
      var label = textOf(el);
      return type === 'checkbox' && /\b(theme|dark|light|mode|system)\b/.test(label)
        || /\b(theme|dark|light|mode|system)\b/.test(label);
    });
    var hasWorkspaceLayout = anyVisible('[role="separator"], [role="tablist"], [role="tab"], [class*="split" i], [class*="pane" i], [class*="tabs" i]')
      || (hasInputControl && hasOutputSurface && /\b(input|editor)\b/.test(bodyText) && /\b(output|result|preview)\b/.test(bodyText));
    var hasSyntaxHighlighting = anyVisible('pre code, code[class*="language-" i], pre[class*="language-" i], .token, [class*="prism" i]')
      || /\b(typescript|tsx|javascript|syntax)\b/.test(bodyText);
    var hasSearchControl = anyVisible('input, textarea, [role="searchbox"], form[role="search"]', function(el) {
      var type = String(el.getAttribute('type') || '').toLowerCase();
      var label = textOf(el);
      return type === 'search'
        || el.getAttribute('role') === 'searchbox'
        || el.getAttribute('role') === 'search'
        || /\b(search|query|find|lookup)\b/.test(label);
    });
    var hasFilterControl = anyVisible('button, a, select, input, [role="button"], [role="tab"], [role="option"]', function(el) {
      var label = textOf(el);
      return /\b(filter|category|categories|tag|tags|sort|all|trending|latest|popular)\b/.test(label);
    });
    var analyticsTermMatches = bodyText.match(/\b(analytics?|metrics?|kpis?|revenue|gmv|views?|conversion|engagement|trend|growth|performance|insights?|traffic|sales|orders|users|sessions|clicks|impressions|retention)\b/g) || [];
    var hasNumbers = /\d/.test(bodyText);
    var hasTable = anyVisible('table, [role="table"], [role="grid"]');
    var hasChartPrimitive = anyVisible('canvas')
      || anyVisible('[aria-label*="chart" i], [aria-label*="graph" i], [class*="chart" i], [class*="graph" i], [class*="spark" i], [class*="metric" i], [class*="kpi" i]');
    var hasAnalyticsSurface = hasTable
      || hasChartPrimitive
      || (analyticsTermMatches.length >= 2 && hasNumbers);

    var hasCanvas = anyVisible('canvas');
    var hasGameEngine = typeof window.kaplay === 'function' || typeof window.kaboom === 'function';

    return {
      hasInputControl,
      hasValidationFeedback,
      hasOutputSurface,
      hasCopyControl,
      hasHistorySurface,
      hasThemeToggle,
      hasWorkspaceLayout,
      hasSyntaxHighlighting,
      hasSearchControl,
      hasFilterControl,
      hasAnalyticsSurface,
      hasCanvas,
      hasGameEngine,
    };
  }).catch(() => ({
    hasInputControl: false,
    hasValidationFeedback: false,
    hasOutputSurface: false,
    hasCopyControl: false,
    hasHistorySurface: false,
    hasThemeToggle: false,
    hasWorkspaceLayout: false,
    hasSyntaxHighlighting: false,
    hasSearchControl: false,
    hasFilterControl: false,
    hasAnalyticsSurface: false,
    hasCanvas: false,
    hasGameEngine: false,
  }));
}
