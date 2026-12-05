#!/usr/bin/env node
/**
 * Workspace URL smoke test.
 *
 * This catches the outer-shell regressions that preview-only tests miss:
 * a /workspace/<uuid> route can hang before DOMContentLoaded or hydrate to
 * an effectively blank main panel while the underlying preview is still
 * available. Pass the concrete URLs from a failed manual QA run.
 *
 * Usage:
 *   node scripts/test-workspace-url-smoke.mjs http://localhost:3000/workspace/<uuid>
 *   node scripts/test-workspace-url-smoke.mjs --urls url1,url2,url3 --timeout-ms 30000
 */

import path from 'path';
import { promises as fs } from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');
const args = parseArgs(process.argv.slice(2));

const urls = [
  ...splitList(args.urls || ''),
  ...(args._ || []),
].filter(Boolean);

if (urls.length === 0) {
  console.error('Usage: node scripts/test-workspace-url-smoke.mjs --urls http://localhost:3000/workspace/<uuid>[,url2]');
  process.exit(2);
}

const timeoutMs = positiveInt(args['timeout-ms'], 30_000);
const minVisibleText = positiveInt(args['min-visible-text'], 40);
const failOnConsoleError = Boolean(args['fail-on-console-error']);
const now = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const artifactDir = path.resolve(
  repoRoot,
  'output',
  'playwright',
  `workspace-url-smoke-${now}`,
);

await fs.mkdir(artifactDir, { recursive: true });

const { chromium } = await import('playwright');
const browser = await chromium.launch({ headless: true });
const results = [];

try {
  for (let i = 0; i < urls.length; i += 1) {
    const url = urls[i];
    const label = `${String(i + 1).padStart(2, '0')}-${sanitize(url)}`;
    const result = await inspectUrl({ browser, url, label });
    results.push(result);
    console.log(`${result.ok ? 'PASS' : 'FAIL'} ${url}`);
    for (const reason of result.reasons) console.log(`  - ${reason}`);
  }
} finally {
  await browser.close().catch(() => {});
}

const resultsPath = path.join(artifactDir, 'results.json');
const reportPath = path.join(artifactDir, 'report.md');
await fs.writeFile(resultsPath, JSON.stringify(results, null, 2));
await fs.writeFile(reportPath, buildReport(results));

const failed = results.filter((result) => !result.ok);
console.log('');
console.log(`Artifacts: ${artifactDir}`);
console.log(`Report: ${reportPath}`);
console.log(`Result: ${failed.length === 0 ? 'all workspace URLs passed' : `${failed.length}/${results.length} failed`}`);

if (failed.length > 0) process.exit(1);

async function inspectUrl({ browser, url, label }) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err?.message || String(err)));
  page.on('requestfailed', (req) => {
    failedRequests.push(`${req.resourceType()} ${req.url()} ${req.failure()?.errorText || ''}`.trim());
  });

  let response = null;
  let navError = null;
  const startedAt = Date.now();
  try {
    response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await page.waitForLoadState('networkidle', { timeout: Math.min(10_000, timeoutMs) }).catch(() => {});
    await page.waitForTimeout(1_000);
  } catch (err) {
    navError = err?.message || String(err);
  }

  const title = await page.title().catch(() => '');
  const bodyText = await page.locator('body').innerText({ timeout: 2_000 }).catch(() => '');
  const signals = await collectWorkspaceSignals(page);
  const screenshot = path.join(artifactDir, `${label}.png`);
  await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
  await page.close().catch(() => {});

  const normalizedBody = bodyText.replace(/\s+/g, ' ').trim();
  const reasons = [];
  const status = response?.status?.() ?? null;
  const okStatus = response?.ok?.() ?? false;

  if (navError) reasons.push(`navigation failed or timed out: ${navError.split('\n')[0]}`);
  if (response && !okStatus) reasons.push(`document returned HTTP ${status}`);
  if (!response && !navError) reasons.push('navigation returned no response');
  if (pageErrors.length > 0) reasons.push(`page JavaScript errors: ${unique(pageErrors).slice(0, 3).join(' | ')}`);
  if (failOnConsoleError && consoleErrors.length > 0) {
    reasons.push(`console errors: ${unique(consoleErrors).slice(0, 3).join(' | ')}`);
  }
  if (normalizedBody.length < minVisibleText) {
    reasons.push(`visible body text too short (${normalizedBody.length} chars)`);
  }
  if (/^skip to main content$/i.test(normalizedBody)) {
    reasons.push('workspace hydrated to skip-link-only body');
  }
  if (new URL(url).pathname.startsWith('/workspace') && signals.length === 0) {
    reasons.push('workspace shell signals missing (Preview, Files, chat input, sidebar, or device toolbar)');
  }

  return {
    url,
    ok: reasons.length === 0,
    status,
    elapsedMs: Date.now() - startedAt,
    title,
    bodySample: normalizedBody.slice(0, 1000),
    signals,
    reasons,
    consoleErrors: unique(consoleErrors).slice(0, 10),
    pageErrors: unique(pageErrors).slice(0, 10),
    failedRequests: unique(failedRequests).slice(0, 10),
    screenshot,
  };
}

async function collectWorkspaceSignals(page) {
  return page.evaluate(() => {
    function visible(el) {
      if (!el || !el.getBoundingClientRect) return false;
      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width >= 1 && rect.height >= 1;
    }

    const found = [];
    const bodyText = String(document.body?.innerText || '');
    for (const text of ['Preview', 'Files', 'Build log', 'Start a build', 'Ask for follow-up changes', 'Chat to build an app']) {
      if (bodyText.includes(text)) found.push(`text:${text}`);
    }

    const selectors = {
      previewTab: '[data-tab-value="preview"]',
      filesTab: '[data-tab-value="files"]',
      sidebarToggle: '[aria-label="Expand sidebar"], [aria-label="Collapse sidebar"]',
      deviceToolbar: '[data-testid="device-frame-toolbar"]',
      promptTextarea: 'textarea',
      promptInput: 'input.mantine-TextInput-input',
    };
    for (const [name, selector] of Object.entries(selectors)) {
      if (Array.from(document.querySelectorAll(selector)).some(visible)) {
        found.push(`selector:${name}`);
      }
    }
    return found;
  }).catch(() => []);
}

function parseArgs(argv) {
  const out = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq >= 0) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  out._ = positionals;
  return out;
}

function splitList(value) {
  return String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function sanitize(value) {
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname}`.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 100);
  } catch {
    return String(value || 'workspace').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 100);
  }
}

function unique(values) {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

function buildReport(results) {
  const lines = [];
  lines.push('# Workspace URL Smoke Report');
  lines.push('');
  lines.push('| URL | Result | Status | Elapsed | Evidence | Screenshot |');
  lines.push('|---|---|---:|---:|---|---|');
  for (const result of results) {
    const evidence = result.reasons.join('<br>') || result.signals.join('<br>');
    lines.push(`| ${result.url} | ${result.ok ? 'PASS' : 'FAIL'} | ${result.status ?? ''} | ${result.elapsedMs}ms | ${evidence.replace(/\|/g, '\\|')} | ${path.basename(result.screenshot)} |`);
  }
  lines.push('');
  return lines.join('\n');
}
