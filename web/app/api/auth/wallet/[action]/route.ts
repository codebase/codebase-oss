import { NextResponse } from 'next/server';
import { getBackendHttpBase } from '@/lib/backend';

const ALLOWED_ACTIONS = new Set(['nonce', 'verify', 'session']);

type RouteContext = {
  params: Promise<{ action: string }>;
};

async function walletProxy(request: Request, context: RouteContext): Promise<Response> {
  const { action } = await context.params;
  if (!ALLOWED_ACTIONS.has(action)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const backendUrl = `${getBackendHttpBase()}/api/auth/wallet/${action}`;
  const headers = new Headers(request.headers);
  headers.delete('host');

  let response: Response;
  try {
    response = await fetch(backendUrl, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.text(),
      redirect: 'manual',
    });
  } catch {
    return NextResponse.json({ error: 'wallet_auth_unavailable' }, { status: 503 });
  }

  const outHeaders = new Headers();
  const contentType = response.headers.get('content-type');
  if (contentType) outHeaders.set('content-type', contentType);

  const setCookies =
    'getSetCookie' in response.headers
      ? (response.headers as Headers & { getSetCookie(): string[] }).getSetCookie()
      : [];
  if (setCookies.length > 0) {
    for (const cookie of setCookies) outHeaders.append('set-cookie', cookie);
  } else {
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) outHeaders.set('set-cookie', setCookie);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: outHeaders,
  });
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return walletProxy(request, context);
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return walletProxy(request, context);
}
