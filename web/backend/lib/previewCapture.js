/**
 * Shared headless-Chromium capture for a project's live preview.
 *
 * Both the workspace "copy snapshot" route (routes/previewSnapshot.js) and the
 * dynamic Open Graph card (services/ogPreview.js) need to launch Playwright,
 * navigate to the project's local preview URL, and screenshot it. This owns
 * that browser lifecycle (launch → context → navigate → close) so the two
 * callers only express what differs: viewport, settle, and what they do with
 * the page once it's loaded.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { env } from './env.js';

/**
 * True if `ip` (an IPv4/IPv6 literal) is a private, loopback, link-local,
 * unique-local, CGNAT, or cloud-metadata address — i.e. somewhere the capture
 * browser must never reach. IPv4-mapped IPv6 (::ffff:a.b.c.d) is unwrapped so
 * it can't smuggle an internal v4 address past the v6 path.
 */
export function ipIsPrivate(ip) {
  let v = String(ip).toLowerCase().trim();
  const mapped = v.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mapped) v = mapped[1];
  if (net.isIPv4(v)) {
    const [a, b] = v.split('.').map(Number);
    if (a === 0 || a === 127 || a === 10) return true;     // this-host / loopback / 10/8
    if (a === 172 && b >= 16 && b <= 31) return true;      // 172.16/12
    if (a === 192 && b === 168) return true;               // 192.168/16
    if (a === 169 && b === 254) return true;               // link-local + cloud metadata
    if (a === 100 && b >= 64 && b <= 127) return true;     // CGNAT 100.64/10
    return false;
  }
  if (net.isIPv6(v)) {
    if (v === '::1' || v === '::') return true;            // loopback / unspecified
    if (/^f[cd]/.test(v)) return true;                     // unique-local fc00::/7
    if (/^fe[89ab]/.test(v)) return true;                  // link-local fe80::/10
    return false;
  }
  return false;
}

async function defaultResolve(host) {
  const addrs = await dns.lookup(host, { all: true });
  return addrs.map((a) => a.address);
}

/**
 * SSRF guard. The capture browser renders attacker-controlled app HTML on the
 * host, so a malicious app could point an <img>/fetch at an internal address
 * (cloud metadata 169.254.169.254, Convex/orchestrator on 172.30.x, other
 * loopback ports) and exfiltrate the response via the screenshot or the cached
 * OG title/body. We allow ONLY the preview's own loopback origin (its assets
 * and same-origin /app-api calls) plus genuinely public hosts; everything else
 * is aborted.
 *
 * Crucially we decide on the RESOLVED ip, not the literal hostname, so a name
 * that resolves to an internal address (DNS rebinding) and alternate encodings
 * the resolver normalises (http://2852039166/) are caught too. `resolve` is
 * injectable for tests.
 */
export async function isBlockedCaptureHost(urlStr, allowPort, resolve = defaultResolve) {
  let host;
  let port;
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false; // data:/blob: — browser-internal
    host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');             // strip [ ] from IPv6 literal
    port = u.port;
  } catch {
    return false;
  }
  // The preview's own loopback origin (its assets + same-origin /app-api) is allowed.
  if ((host === '127.0.0.1' || host === 'localhost' || host === '::1') && port === String(allowPort)) {
    return false;
  }
  // Literal IP → decide directly (no DNS; still blocks if resolution is down).
  if (net.isIP(host)) return ipIsPrivate(host);
  // Hostname → resolve and block if ANY address is internal. Fail closed.
  try {
    const addrs = await resolve(host);
    return addrs.some(ipIsPrivate);
  } catch {
    return true;
  }
}

/**
 * Install the SSRF guard on a Playwright BrowserContext or Page: every request
 * (the navigation AND every subresource the page fetches) to an internal target
 * is aborted. `allowPort` is the preview's own loopback port.
 */
export async function installSsrfGuard(routable, allowPort = env.PORT) {
  await routable.route('**/*', async (route) => {
    if (await isBlockedCaptureHost(route.request().url(), allowPort)) {
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
}

/**
 * Launch Chromium, open the project's preview, hand the page to `fn`, and
 * always tear the browser down. `fn(page, response)` returns whatever the
 * caller needs (a PNG buffer, metadata, …) and that value is returned as-is.
 *
 * @param {{ projectId: string, width?: number, height?: number,
 *   deviceScaleFactor?: number, bypassCSP?: boolean, timeout?: number }} opts
 * @param {(page: import('playwright').Page, response: import('playwright').Response | null) => Promise<any>} fn
 */
// Every capture is a whole Chromium process; past this many at once a burst
// of requests would exhaust the host, so extra callers are refused outright.
export const MAX_CONCURRENT_CAPTURES = 2;
let activeCaptures = 0;
let loadPlaywright = () => import('playwright');

export function __setPlaywrightLoaderForTests(loader) {
  loadPlaywright = loader || (() => import('playwright'));
}

export async function withPreviewPage(
  { projectId, width = 1280, height = 800, deviceScaleFactor = 2, bypassCSP = true, timeout = 8000 },
  fn,
) {
  if (activeCaptures >= MAX_CONCURRENT_CAPTURES) {
    const err = new Error('preview capture busy');
    err.code = 'CAPTURE_BUSY';
    throw err;
  }
  activeCaptures += 1;
  const targetUrl = `http://127.0.0.1:${env.PORT}/preview/${encodeURIComponent(projectId)}/`;
  let browser;
  try {
    const playwright = await loadPlaywright();
    browser = await playwright.chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor,
      // Block nothing of the user's own app; bypassCSP only loosens the
      // browser so same-origin preview assets always render.
      bypassCSP,
    });
    // SSRF guard — abort any request to an internal/loopback target.
    await installSsrfGuard(context, env.PORT);
    const page = await context.newPage();
    const response = await page.goto(targetUrl, { waitUntil: 'networkidle', timeout });
    return await fn(page, response);
  } finally {
    activeCaptures -= 1;
    if (browser) await browser.close().catch(() => {});
  }
}
