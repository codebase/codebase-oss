/**
 * Preview Health Probe (P0-3)
 *
 * After startServer() returns, the listening port doesn't prove the app
 * is actually serving content — Next.js / Express / Vite can bind the
 * port and then crash on the first request. This probe hits the URL on
 * a loop until it returns 2xx/3xx/4xx (4xx still means "alive") or the
 * deadline passes.
 *
 * Open-model invariant: a "complete" build must serve at least one
 * request without a 5xx or a connection refusal. Anything less surfaces
 * as previewState='failed' so the frontend never shows a green badge
 * over a dead iframe.
 */

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_INTERVAL_MS = 1_000;

/**
 * @param {{
 *   url: string,
 *   timeoutMs?: number,
 *   intervalMs?: number,
 *   fetchFn?: typeof fetch,
 *   now?: () => number,
 *   sleep?: (ms: number) => Promise<void>,
 * }} opts
 * @returns {Promise<{ healthy: true, latencyMs: number, status: number }
 *                 | { healthy: false, reason: string, lastStatus: number | null, attempts: number }>}
 */
export async function probePreviewHealthy(opts) {
  const {
    url,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    intervalMs = DEFAULT_INTERVAL_MS,
    fetchFn = globalThis.fetch,
    now = () => Date.now(),
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = opts;

  const deadline = now() + timeoutMs;
  let lastStatus = null;
  let lastError = null;
  let attempts = 0;

  while (now() < deadline) {
    attempts += 1;
    const start = now();
    try {
      const res = await fetchFn(url, { method: 'GET' });
      lastStatus = res.status;
      // 2xx/3xx clearly healthy. 4xx means the server is alive — auth
      // or routing concerns are orthogonal to liveness for a probe.
      // Only 5xx or network refusal counts as unhealthy.
      if (res.status >= 200 && res.status < 500) {
        return { healthy: true, latencyMs: now() - start, status: res.status };
      }
    } catch (err) {
      lastError = err?.message || String(err);
    }
    if (now() + intervalMs >= deadline) break;
    await sleep(intervalMs);
  }

  return {
    healthy: false,
    reason: lastError || (lastStatus ? `HTTP ${lastStatus}` : 'no response before deadline'),
    lastStatus,
    attempts,
  };
}
