// Pure, test-friendly helpers used by the middleware canonical redirects.
// Extracted so we can unit-test the rules in isolation without standing up
// NextRequest/NextResponse machinery.

export interface RedirectDecision {
  redirectTo?: string;
  status?: 308;
}

const SETTINGS_HOST = 'settings.codebase.design';
const APP_SETTINGS_HOST = 'app.codebase.design';

export function applyRequestHost(url: URL, host: string): URL {
  if (!host) return url;
  const authority = new URL(`${url.protocol}//${host}`);
  url.hostname = authority.hostname;
  url.port = authority.port;
  return url;
}

export function decideCanonicalRedirect(opts: {
  url: string;
  host: string;
  pathname: string;
  redirectsEnabled?: boolean;
}): RedirectDecision {
  const { url, host, pathname, redirectsEnabled = true } = opts;
  if (!redirectsEnabled) return {};

  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/api') ||
    pathname.startsWith('/.well-known') ||
    pathname.startsWith('/monitoring')
  ) {
    return {};
  }

  const shouldNormalizeHost = host.startsWith('www.');
  const normalizedPathname = pathname === '/'
    ? pathname
    : pathname.replace(/\/+$/, '') || '/';
  const shouldStripTrailingSlash = normalizedPathname !== pathname;

  if (host === SETTINGS_HOST) {
    const u = new URL(url);
    u.protocol = 'https:';
    u.hostname = APP_SETTINGS_HOST;
    u.port = '';
    u.pathname = normalizedPathname === '/'
      ? '/settings'
      : normalizedPathname.startsWith('/settings')
        ? normalizedPathname
        : `/settings${normalizedPathname}`;
    return { redirectTo: u.toString(), status: 308 };
  }

  // Normalize host + trailing slash together so mixed requests settle in
  // one cacheable 308 instead of chaining through two redirects.
  if (shouldNormalizeHost || shouldStripTrailingSlash) {
    const u = new URL(url);
    applyRequestHost(u, shouldNormalizeHost ? host.slice(4) : host);
    if (shouldStripTrailingSlash) {
      u.pathname = normalizedPathname;
    }
    return { redirectTo: u.toString(), status: 308 };
  }

  return {};
}

// Whether the current environment should emit X-Robots-Tag: noindex,nofollow.
// Centralized so both middleware and route handlers ask the same question.
export function shouldApplyStagingNoindex(env?: string | undefined): boolean {
  const resolved = env ?? process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV;
  if (!resolved) return false;
  return resolved !== 'production';
}
