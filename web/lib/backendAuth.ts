let tokenPromise: Promise<string | null> | null = null;
let tokenPending = false;
let tokenExpiresAt = 0;
let tokenRetryAfter = 0;

const WS_PROTOCOL_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// A cold Next route can take seconds to answer; aborting early turned a slow
// token mint into a 401 on checkout and top-up.
export const TOKEN_FETCH_TIMEOUT_MS = 5_000;
// Short backoff after an error so websocket reconnects do not hammer Next,
// without pinning a signed-in user to anonymous for long.
export const TOKEN_FAILURE_BACKOFF_MS = 2_000;

async function fetchBackendAuthToken(): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TOKEN_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch('/api/trpc-token', {
      credentials: 'same-origin',
      signal: controller.signal,
    });
    if (!res.ok) {
      tokenExpiresAt = 0;
      tokenRetryAfter = Date.now() + TOKEN_FAILURE_BACKOFF_MS;
      return null;
    }
    const data = (await res.json()) as { token?: string; expiresAt?: number };
    if (!data.token || !data.expiresAt) {
      // Signed out is an answer, not a failure: never cache it, so the first
      // call after sign-in mints a token.
      tokenExpiresAt = 0;
      tokenRetryAfter = 0;
      return null;
    }
    tokenExpiresAt = data.expiresAt;
    tokenRetryAfter = 0;
    return data.token;
  } catch {
    tokenExpiresAt = 0;
    tokenRetryAfter = Date.now() + TOKEN_FAILURE_BACKOFF_MS;
    return null;
  } finally {
    clearTimeout(timeout);
    tokenPending = false;
  }
}

export async function getBackendAuthToken(): Promise<string | null> {
  if (Date.now() < tokenRetryAfter) {
    return tokenPromise ?? null;
  }
  // Refresh one minute before expiry so an in-flight request never carries
  // a token that is about to expire.
  if (!tokenPending && (!tokenPromise || Date.now() > tokenExpiresAt - 60_000)) {
    tokenPending = true;
    tokenPromise = fetchBackendAuthToken();
  }
  return tokenPromise;
}

/** Read the persisted anon id from localStorage without creating one. */
export function readAnonUserId(): string | null {
  if (typeof globalThis.localStorage === 'undefined') return null;
  try {
    const id = globalThis.localStorage.getItem('codebase_anon_id');
    return id && /^anon_[a-f0-9-]{8,}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function buildBackendBearerSubprotocol(token: string | null): string | undefined {
  if (!token) return undefined;
  const protocol = `bearer.${token}`;
  return WS_PROTOCOL_TOKEN_RE.test(protocol) ? protocol : undefined;
}

/**
 * `fetch` for backend routes behind `requireAuthOrSession`. The backend is a
 * different origin from the page, so a bare `fetch` sends no cookie and no
 * token and every owner-checked route answers 401. This carries both: the
 * cookie where the deployment shares it, and the Bearer token everywhere.
 * An explicit Authorization header from the caller wins.
 */
export async function authedBackendFetch(url: string | URL, opts: RequestInit = {}): Promise<Response> {
  const token = await getBackendAuthToken();
  const headers = new Headers(opts.headers);
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { credentials: 'include', ...opts, headers });
}

export function __resetBackendAuthTokenCacheForTests(): void {
  tokenPromise = null;
  tokenPending = false;
  tokenExpiresAt = 0;
  tokenRetryAfter = 0;
}
