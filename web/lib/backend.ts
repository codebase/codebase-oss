/**
 * Shared backend URL resolution — single source of truth.
 * Used by workspace, gallery, header, and any component that talks to the backend.
 */

/**
 * `fetch` wrapper that always includes credentials so the NextAuth
 * session cookie reaches the Express backend, regardless of whether
 * the resolved backend base URL is same-origin or cross-origin. The
 * backend's `requireAuthOrSession` middleware reads the cookie to
 * derive the user identity for project-ownership checks.
 *
 * Drop-in replacement for `fetch(url, opts)`.
 */
export function backendFetch(url: string | URL, opts: RequestInit = {}): Promise<Response> {
  return fetch(url, { credentials: 'include', ...opts });
}

function normalizeHttpBase(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export const getBackendHttpBase = (): string => {
  // Canonical knob: a single base URL for all browser API calls
  // (production currently uses https://codebase.design/api).
  // Takes precedence over every legacy resolution path below.
  const canonical = normalizeHttpBase(process.env.NEXT_PUBLIC_API_BASE_URL);
  if (canonical) return canonical;

  const explicit = normalizeHttpBase(process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE);
  // Loopback is pinned to IPv4 on the server. The backend binds env.HOST,
  // which defaults to 0.0.0.0 (IPv4 only), while `localhost` resolves to ::1
  // first — so an IPv6 attempt is refused outright. Caddy already pins
  // 127.0.0.1:3001 for the same reason; server-side fetches must match.
  if (typeof window === 'undefined') return explicit || 'http://127.0.0.1:3001';

  if (explicit) return explicit;

  const host = process.env.NEXT_PUBLIC_BACKEND_HOST || 'localhost';
  const port = process.env.NEXT_PUBLIC_BACKEND_HTTP_PORT || '3001';

  const isLocalhost = host === 'localhost' || host === '127.0.0.1';
  const pageIsLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (isLocalhost && !pageIsLocalhost) {
    return `${window.location.origin}/api`;
  }
  const protocol = isLocalhost
    ? 'http'
    : (window.location.protocol === 'https:' ? 'https' : 'http');

  return `${protocol}://${host}:${port}`;
};

/**
 * Derive a WebSocket URL from an HTTP(S) base: https→wss, http→ws, `/ws` path.
 * e.g. `https://api.codebase.design` → `wss://api.codebase.design/ws`.
 */
export function deriveWsUrlFromHttpBase(httpBase: string): string {
  const parsed = new URL(httpBase);
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  parsed.pathname = '/ws';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString().replace(/\/$/, '');
}

/**
 * WebSocket URL resolution — single source of truth, mirrors getBackendHttpBase.
 * Precedence: explicit NEXT_PUBLIC_BACKEND_WS_URL → derived from the canonical
 * NEXT_PUBLIC_API_BASE_URL → legacy host/port split. The canonical path yields
 * `wss://api.codebase.design/ws` in production; legacy paths are untouched.
 */
export const getBackendWsUrl = (): string => {
  const explicit = process.env.NEXT_PUBLIC_BACKEND_WS_URL;
  if (explicit) return explicit;

  const canonical = normalizeHttpBase(process.env.NEXT_PUBLIC_API_BASE_URL);
  if (canonical) return deriveWsUrlFromHttpBase(canonical);

  const host = process.env.NEXT_PUBLIC_BACKEND_HOST || 'localhost';
  const port = process.env.NEXT_PUBLIC_BACKEND_WS_PORT || '3001';
  const isLocalhost = host === 'localhost' || host === '127.0.0.1';

  // Legacy: a reverse proxy (nginx/Caddy) strips /api → /ws in production;
  // locally the backend WS server listens directly on /ws.
  const wsPath = isLocalhost ? '/ws' : '/api/ws';

  if (typeof window === 'undefined') {
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    const protocol = isLocalhost
      ? 'ws'
      : (appUrl?.startsWith('https') ? 'wss' : 'ws');
    return `${protocol}://${host}:${port}${wsPath}`;
  }

  const pageIsLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  if (isLocalhost && !pageIsLocalhost) {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${protocol}://${window.location.host}/ws`;
  }

  const protocol = isLocalhost
    ? 'ws'
    : (window.location.protocol === 'https:' ? 'wss' : 'ws');
  return `${protocol}://${host}:${port}${wsPath}`;
};
