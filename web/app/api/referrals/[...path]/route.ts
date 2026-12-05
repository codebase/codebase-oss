const BACKEND_URL =
  process.env.BACKEND_HTTP_BASE ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE ||
  process.env.NEXT_PUBLIC_BACKEND_URL ||
  'http://127.0.0.1:3001';

const LOOPBACK_BACKEND_URL = 'http://127.0.0.1:3001';
const BACKEND_TIMEOUT_MS = 1200;

function isPendingReferralRequest(pathname: string) {
  return pathname === '/api/referrals/me/pending-ref';
}

function resolveBackendUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.toString();
    }
  } catch {
    return null;
  }

  return null;
}

function unavailableResponse(request: Request) {
  const url = new URL(request.url);

  if (isPendingReferralRequest(url.pathname)) {
    return Response.json(
      { code: null },
      { headers: { 'cache-control': 'no-store' } },
    );
  }

  return Response.json(
    { error: 'referrals_unavailable' },
    { status: 503, headers: { 'cache-control': 'no-store' } },
  );
}

async function proxyReferrals(request: Request) {
  const url = new URL(request.url);
  const backendUrl = resolveBackendUrl(BACKEND_URL);
  if (!backendUrl) return unavailableResponse(request);

  let target = new URL(`${url.pathname}${url.search}`, backendUrl);

  // The env chain above includes public vars, which in production hold this
  // site's own origin. Proxying there would make the route call itself — an
  // infinite recursion that pins the server. Fall back to the loopback backend.
  if (target.origin === url.origin) {
    target = new URL(`${url.pathname}${url.search}`, LOOPBACK_BACKEND_URL);
  }
  const headers = new Headers(request.headers);

  headers.delete('host');
  headers.delete('content-length');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), BACKEND_TIMEOUT_MS);

  try {
    const res = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
      signal: controller.signal,
      duplex: 'half',
    } as RequestInit & { duplex?: 'half' });

    const responseHeaders = new Headers(res.headers);
    responseHeaders.delete('connection');
    responseHeaders.delete('keep-alive');
    responseHeaders.delete('transfer-encoding');

    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers: responseHeaders,
    });
  } catch {
    return unavailableResponse(request);
  } finally {
    clearTimeout(timeout);
  }
}

export const GET = proxyReferrals;
export const POST = proxyReferrals;
export const PUT = proxyReferrals;
export const PATCH = proxyReferrals;
export const DELETE = proxyReferrals;
