import { auth } from '@/lib/auth';
import { LOCALE_COOKIE, isSupportedLocale, type SupportedLocale } from '@/i18n/config';
import { NextResponse } from 'next/server';
import { applyRequestHost, decideCanonicalRedirect, shouldApplyStagingNoindex } from '@/lib/seo/redirect';
import { isQaOverrideActive } from '@/lib/qaOverride';
import { safeReturnPath } from '@/lib/authRedirect';

// Inlined from lib/devSettingsBypass to sidestep a Turbopack edge-runtime
// module-resolution bug (Next 15.5.4) that fails to find small single-export
// helpers imported into middleware.
function isDevSettingsBypassEnabled(): boolean {
  return process.env.NODE_ENV === 'development'
    && process.env.NEXT_PUBLIC_DEV_SETTINGS_BYPASS === 'true';
}

const REFERRAL_CODE_PATTERN = /^[a-z0-9-]{4,24}$/;
const UTM_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'] as const;
const UTM_VALUE_PATTERN = /^[\w.\-+ ]{1,128}$/;
const TRACKING_COOKIE_OPTS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 30 * 24 * 60 * 60, // 30 days
};
const LOCALE_COOKIE_OPTS = {
  httpOnly: false,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 365 * 24 * 60 * 60, // 1 year
};

// QA session cookies. The httpOnly cookie carries the full token for
// server-side re-validation on every request; the paired non-httpOnly
// cookie surfaces just the tester id so client components can gate UI
// without re-reading the secret.
const QA_SESSION_TTL_SECONDS = 8 * 60 * 60; // 8h — matches a typical QA day
const QA_TOKEN_COOKIE = 'codebase-qa-token';
const QA_USER_COOKIE = 'codebase-qa-user';

// Admin panel passkey gate. Two-layer defense:
//   1) URL passkey must match ADMIN_PASSKEY env before the route renders.
//      Silent 404 on miss — no leaked existence, no brute-force surface.
//   2) Convex side still enforces users.role ∈ {founder,admin,staff} on
//      every admin function call — see convex/admin/auth.ts.
// Cookie persists for 24h so operators don't re-append the passkey.
const ADMIN_COOKIE = 'codebase-admin-gate';
// Non-httpOnly companion cookie read by the client sidebar to decide
// whether to surface admin-only nav links (e.g. /admin). Not a
// security gate — the real gate is the httpOnly ADMIN_COOKIE above plus
// the Convex role check.
const ADMIN_UI_COOKIE = 'codebase-admin-ui';
const ADMIN_TTL_SECONDS = 24 * 60 * 60;

function extractQaUserId(token: string): string | null {
  const parts = token.split('-');
  return parts.length >= 2 ? parts[parts.length - 1]!.toLowerCase() : null;
}

function normalizeLocaleParam(value: string | null): SupportedLocale | null {
  if (!value) return null;
  const locale = value.trim().toLowerCase().replace('_', '-').split('-')[0]!;
  return isSupportedLocale(locale) ? locale : null;
}

function replaceCookieValue(
  cookieHeader: string | null,
  name: string,
  value: string
): string {
  const nextCookie = `${name}=${encodeURIComponent(value)}`;
  const existingCookies = (cookieHeader ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.startsWith(`${name}=`));

  return [...existingCookies, nextCookie].join('; ');
}

// Compute tracking cookies from URL params. Cookies persist for attribution
// while the URL params remain intact so analytics/history can see them.
function computeTrackingCookies(searchParams: URLSearchParams): Array<{ name: string; value: string }> {
  const cookies: Array<{ name: string; value: string }> = [];

  const refCode = searchParams.get('ref');
  if (refCode) {
    const normalized = refCode.trim().toLowerCase();
    if (REFERRAL_CODE_PATTERN.test(normalized)) {
      cookies.push({ name: 'codebase-ref', value: normalized });
    }
  }

  for (const param of UTM_PARAMS) {
    const raw = searchParams.get(param);
    if (raw && UTM_VALUE_PATTERN.test(raw)) {
      cookies.push({ name: `codebase-${param.replace('_', '-')}`, value: raw });
    }
  }

  return cookies;
}

// Adds X-Robots-Tag: noindex on any response from a non-production
// environment. Second layer of defense above robots.ts — even if a
// request bypasses robots.txt (shared-link previews, unfurlers), the
// header still pins crawlers out.
function applyStagingNoindex(response: NextResponse): NextResponse {
  if (shouldApplyStagingNoindex()) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return response;
}

export default auth((req) => {
  const { pathname, searchParams } = req.nextUrl;
  const isLoggedIn = !!req.auth;
  const allowDevSettingsBypass = isDevSettingsBypassEnabled();
  const localeOverride = normalizeLocaleParam(searchParams.get('locale'));
  const requestHost = req.headers.get('host') ?? '';
  const redirectUrl = (target: string | URL): URL => {
    const url = new URL(target, req.url);
    return applyRequestHost(url, requestHost);
  };

  const withLocaleCookie = (response: NextResponse): NextResponse => {
    if (!localeOverride) return response;
    response.cookies.set(LOCALE_COOKIE, localeOverride, LOCALE_COOKIE_OPTS);
    return response;
  };

  const nextResponse = (): NextResponse => {
    if (!localeOverride) return NextResponse.next();

    const requestHeaders = new Headers(req.headers);
    requestHeaders.set(
      'cookie',
      replaceCookieValue(req.headers.get('cookie'), LOCALE_COOKIE, localeOverride)
    );

    return NextResponse.next({
      request: {
        headers: requestHeaders,
      },
    });
  };

  // Canonical normalization runs first so redirects reach the browser
  // without the auth switch rewriting them. Cheap on cache-hit paths;
  // short-circuit on non-SEO internal paths inside the helper.
  const canonical = decideCanonicalRedirect({
    url: req.url,
    host: requestHost,
    pathname,
    redirectsEnabled:
      process.env.NEXT_PUBLIC_SEO_CANONICAL_REDIRECTS !== 'false',
  });
  if (canonical.redirectTo) {
    return applyStagingNoindex(
      withLocaleCookie(
        NextResponse.redirect(canonical.redirectTo, canonical.status ?? 308)
      )
    );
  }

  const trackingCookies = computeTrackingCookies(searchParams);
  const withTracking = (response: NextResponse): NextResponse => {
    for (const { name, value } of trackingCookies) {
      response.cookies.set(name, value, TRACKING_COOKIE_OPTS);
    }
    return applyStagingNoindex(withLocaleCookie(response));
  };

  const isAuthRoute = pathname === '/sign-in' || pathname === '/sign-up';
  const isSettingsRoute = pathname.startsWith('/settings');
  const isReferralsRoute = pathname.startsWith('/referrals');
  const isAdminRoute = pathname.startsWith('/admin');

  // QA token override — grants access to all protected routes.
  // QA_TOKEN may be a comma-separated list so multiple testers can carry
  // distinct tokens. A URL ?token= activates a QA session: we persist it
  // as an httpOnly cookie so internal navigation doesn't drop the bypass.
  const urlToken = searchParams.get('token');
  const cookieToken = req.cookies.get(QA_TOKEN_COOKIE)?.value ?? null;
  const qaToken = urlToken ?? cookieToken;
  // Gated policy (B11): disabled in production unless QA_ALLOW_IN_PROD=true, and
  // requires a >=16-char token — so QA_TOKEN alone can't silently open a bypass.
  const isQaOverride = isQaOverrideActive(qaToken);
  const qaUserId = isQaOverride && qaToken ? extractQaUserId(qaToken) : null;
  const shouldEstablishQaSession = !!(urlToken && isQaOverride);

  const withQaSession = (response: NextResponse): NextResponse => {
    if (!shouldEstablishQaSession || !qaToken) return response;
    response.cookies.set(QA_TOKEN_COOKIE, qaToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: QA_SESSION_TTL_SECONDS,
    });
    if (qaUserId) {
      response.cookies.set(QA_USER_COOKIE, qaUserId, {
        httpOnly: false,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: QA_SESSION_TTL_SECONDS,
      });
    }
    return response;
  };

  // ── Admin passkey gate ──────────────────────────────────────────
  let _adminCookieRefresh: string | null = null;
  if (isAdminRoute) {
    const expected = process.env.ADMIN_PASSKEY || '';
    const urlPasskey = searchParams.get('passkey');
    const cookiePasskey = req.cookies.get(ADMIN_COOKIE)?.value ?? null;
    const matchesExpected = (candidate: string | null) => {
      if (!expected || !candidate || candidate.length !== expected.length) return false;
      // Web Crypto subtle is async; this hot path uses a manual constant-time
      // compare so the middleware stays sync (Edge runtime constraint).
      let diff = 0;
      for (let i = 0; i < expected.length; i++) {
        diff |= expected.charCodeAt(i) ^ candidate.charCodeAt(i);
      }
      return diff === 0;
    };
    const passkeyValid = matchesExpected(urlPasskey) || matchesExpected(cookiePasskey);

    if (!passkeyValid) {
      return new NextResponse(null, { status: 404 });
    }

    if (matchesExpected(urlPasskey)) {
      const cleanUrl = redirectUrl(req.url);
      cleanUrl.searchParams.delete('passkey');
      const response = NextResponse.redirect(cleanUrl);
      response.cookies.set(ADMIN_COOKIE, expected, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: ADMIN_TTL_SECONDS,
      });
      response.cookies.set(ADMIN_UI_COOKIE, '1', {
        httpOnly: false,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: ADMIN_TTL_SECONDS,
      });
      return withQaSession(withTracking(response));
    }
    // Cookie-validated — refresh path=/ so old path=/admin cookies get
    // upgraded (needed for /api/* requests routed through nginx).
    _adminCookieRefresh = expected;
  }

  // Logged-in users hitting auth pages → redirect to workspace
  if (isAuthRoute && isLoggedIn) {
    return withQaSession(withTracking(NextResponse.redirect(redirectUrl('/workspace'))));
  }

  // QA token on auth pages → skip sign-in, go to intended destination. The
  // token rides in the httpOnly cookie set by withQaSession, never the URL.
  if (isAuthRoute && isQaOverride) {
    const safeTarget = safeReturnPath(searchParams.get('redirect'), req.nextUrl.origin);
    const targetUrl = redirectUrl(safeTarget);
    return withQaSession(withTracking(NextResponse.redirect(targetUrl)));
  }

  // /settings and /referrals require auth (dev bypass and QA token cover both)
  if ((isSettingsRoute || isReferralsRoute) && !isLoggedIn && (allowDevSettingsBypass || isQaOverride)) {
    return withQaSession(withTracking(nextResponse()));
  }

  if ((isSettingsRoute || isReferralsRoute) && !isLoggedIn) {
    const signInUrl = redirectUrl('/login');
    signInUrl.searchParams.set('redirect', pathname);
    return withQaSession(withTracking(NextResponse.redirect(signInUrl)));
  }

  // Everything else (including /workspace) passes through
  const response = withQaSession(withTracking(nextResponse()));
  if (_adminCookieRefresh) {
    response.cookies.set(ADMIN_COOKIE, _adminCookieRefresh, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: ADMIN_TTL_SECONDS,
    });
  }
  return response;
});

export const config = {
  matcher: [
    '/sign-in',
    '/sign-up',
    '/workspace/:path*',
    '/settings/:path*',
    '/referrals/:path*',
    '/admin/:path*',   // passkey-gated admin panel
    '/admin',
    // Landing + marketing routes: matched so (a) ?ref= / UTM cookies stick,
    // (b) staging gets X-Robots-Tag: noindex, (c) www→apex and trailing
    // slash normalize without the auth redirects firing on them.
    '/',
    '/pricing',
    '/gallery/:path*',
    '/gallery',
    '/templates/:path*',
    '/templates',
    '/downloads',
    '/terms',
    '/privacy',
    '/dpa',
    '/projects/:path*',
    '/projects',
    '/checkout/:path*',
    '/checkout',
    '/chat',
    '/login/:path*',
    '/login',
    // Discovery files — matched so X-Robots-Tag: noindex attaches on
    // staging even though robots.ts already says disallow. Two-layer
    // defense: a crawler that skips robots.txt still cannot index.
    '/llms.txt',
    '/llms-full.txt',
    '/robots.txt',
    '/sitemap.xml',
    '/manifest.webmanifest',
  ],
};
