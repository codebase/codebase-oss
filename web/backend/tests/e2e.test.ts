/**
 * E2E tests — verify tRPC endpoints return the same data as old Express routes.
 *
 * These tests hit a live backend only when explicitly enabled.
 * Point at a different backend with the E2E_BACKEND_URL env var, e.g.
 *   E2E_BACKEND_URL=http://10.0.0.43:3001 npx vitest run e2e
 *
 * Local dev often has a partially configured backend on :3001. Reaching
 * that process is not enough to make deterministic assertions, so the suite
 * is skipped unless RUN_BACKEND_E2E=1 or E2E_BACKEND_URL is set.
 */
import { describe, it, expect } from 'vitest';

const BASE = process.env.E2E_BACKEND_URL || 'http://localhost:3001';
const enabled = process.env.RUN_BACKEND_E2E === '1' || Boolean(process.env.E2E_BACKEND_URL);

// Check reachability once at module load time via top-level await.
// A 2-second timeout means the check adds at most 2s to a test run
// when the backend is down.
async function isBackendReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/health`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Probes a specific endpoint and returns true only when it responds with JSON.
// Used to gate suites whose endpoints are served by sub-routers that may be
// absent on partially-booted backends (e.g. only /health is mounted).
async function isJsonEndpointReachable(path: string): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}${path}`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    return ct.includes('application/json');
  } catch {
    return false;
  }
}

const backendReachable = enabled && (await isBackendReachable());
const MODELS_LIST_PATH = `/trpc/models.list?input=${encodeURIComponent('{"all":true}')}`;
const modelsReachable = backendReachable && (await isJsonEndpointReachable(MODELS_LIST_PATH));

if (!enabled) {
  // eslint-disable-next-line no-console
  console.info(
    '[e2e] Backend parity suite disabled — set RUN_BACKEND_E2E=1 or E2E_BACKEND_URL to enable it.',
  );
} else if (!backendReachable) {
  // eslint-disable-next-line no-console
  console.info(
    `[e2e] Backend at ${BASE} is not reachable — skipping e2e parity suite. ` +
      `Set E2E_BACKEND_URL to point at a live backend to enable these tests.`,
  );
}

async function fetchJson(url: string, options?: RequestInit) {
  const res = await fetch(url, options);
  return res.json();
}

describe.skipIf(!backendReachable)('e2e: health', () => {
  it('old route returns status ok', async () => {
    const data = await fetchJson(`${BASE}/health`);
    expect(data.status).toBe('ok');
  });

  it('tRPC route returns status ok', async () => {
    const data = await fetchJson(`${BASE}/trpc/health.check`);
    expect(data.result.data.status).toBe('ok');
  });

  it('both return same shape', async () => {
    const old = await fetchJson(`${BASE}/health`);
    const trpc = await fetchJson(`${BASE}/trpc/health.check`);
    const trpcData = trpc.result.data;

    expect(trpcData.status).toBe(old.status);
  });
});

describe.skipIf(!modelsReachable)('e2e: models', () => {
  it('tRPC route returns models', async () => {
    const data = await fetchJson(`${BASE}${MODELS_LIST_PATH}`);
    const trpcData = data.result.data;
    expect(Array.isArray(trpcData.models)).toBe(true);
    expect(trpcData.models.length).toBeGreaterThan(0);
    expect(trpcData.defaultModel).toBeDefined();
  });
});

describe.skipIf(!backendReachable)('e2e: credits', () => {
  it('tRPC credit status returns available', async () => {
    const data = await fetchJson(`${BASE}/trpc/credits.status`);
    expect(typeof data.result.data.available).toBe('boolean');
  });

  it('tRPC rejects unauthenticated balance requests', async () => {
    const data = await fetchJson(`${BASE}/trpc/credits.balance?input=${encodeURIComponent('{}')}`);
    expect(data.error).toBeDefined();
    expect(data.error.data.code).toBe('UNAUTHORIZED');
  });
});

describe.skipIf(!backendReachable)('e2e: validation', () => {
  it('tRPC rejects bad arcade submission', async () => {
    const data = await fetchJson(`${BASE}/trpc/arcade.submitScore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gameId: 'test', initials: 'bad', score: -1, wave: 0 }),
    });
    expect(data.error).toBeDefined();
    expect(data.error.data.code).toBe('BAD_REQUEST');
  });

  it('tRPC rejects unauthenticated session saves before validating input', async () => {
    const data = await fetchJson(`${BASE}/trpc/sessions.save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'test' }),
    });
    expect(data.error).toBeDefined();
    expect(data.error.data.code).toBe('UNAUTHORIZED');
  });
});
