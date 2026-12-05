// Pure resolver for the NextAuth `redirect` callback. Extracted so it can
// be unit-tested without spinning up NextAuth.
//
// Allowed targets:
//   1. The configured Tauri custom-protocol callback (when the runtime flag
//      is on). Required for OAuth deep-links — the shell's deep-link handler
//      receives the URL and forwards the auth code through the WebView.
//   2. Same-origin relative URLs (`/foo`).
//   3. Same-origin absolute URLs.
// Everything else collapses to baseUrl, matching NextAuth's default safety.

export interface RedirectEnv {
  tauriRuntimeEnabled: boolean;
  tauriOAuthCallback: string;
}

const CONTROL_CHARS = /[\u0000-\u001F\u007F]/g;

/**
 * The one guard for any user-supplied return path (?redirect=, wallet login,
 * middleware QA hops). Resolves `raw` against `origin` the way a browser would
 * (so `/\evil.com` and tab-smuggled `//evil.com` are caught), requires the
 * same origin, and returns only pathname + search + hash.
 */
export function safeReturnPath(
  raw: string | null | undefined,
  origin: string | null | undefined,
  fallback = '/workspace',
): string {
  if (!raw || !origin) return fallback;
  try {
    const base = new URL(origin);
    const target = new URL(raw.replace(CONTROL_CHARS, ''), base);
    if (target.origin !== base.origin) return fallback;
    const path = `${target.pathname}${target.search}${target.hash}`;
    // `/.//evil.com` normalises to `//evil.com`, which a later navigation
    // would treat as protocol-relative.
    if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return fallback;
    return path;
  } catch {
    return fallback;
  }
}

export function resolveSameOriginPath(
  value: string | null | undefined,
  baseUrl: string | null | undefined,
): string | null {
  if (!value || !baseUrl) return null;
  try {
    const base = new URL(baseUrl);
    const target = new URL(value, base);
    if (target.origin !== base.origin) return null;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return null;
  }
}

export function readRedirectEnv(env: NodeJS.ProcessEnv = process.env): RedirectEnv {
  return {
    tauriRuntimeEnabled: env.NEXT_PUBLIC_TAURI_RUNTIME_ENABLED === 'true',
    tauriOAuthCallback: env.NEXT_PUBLIC_TAURI_OAUTH_CALLBACK || 'codebase://auth/callback',
  };
}

export function resolveSignInRedirect(
  url: string,
  baseUrl: string,
  env: RedirectEnv = readRedirectEnv(),
): string {
  if (env.tauriRuntimeEnabled) {
    const allowed = env.tauriOAuthCallback;
    if (url === allowed || url.startsWith(`${allowed}?`) || url.startsWith(`${allowed}#`)) {
      return url;
    }
  }
  if (url.startsWith('/')) return `${baseUrl}${url}`;
  try {
    if (new URL(url).origin === baseUrl) return url;
  } catch {
    // Malformed URL — fall through to baseUrl.
  }
  return baseUrl;
}
