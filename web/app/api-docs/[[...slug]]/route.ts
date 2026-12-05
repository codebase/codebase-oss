/**
 * Own the API reference HTML in Next while Express remains the OpenAPI source.
 */

import { SCALAR_BUNDLE_PATH } from '@/lib/apiDocsConfig';

const DEFAULT_BACKEND_HTTP_BASE = 'http://127.0.0.1:3001';
const UNAVAILABLE_BODY = { error: 'API documentation backend unavailable' };
const API_DOCS_ROOT = '/api-docs/';
const API_DOCS_JSON = '/api-docs/json';
const API_DOCS_ASSETS = '/api-docs/assets';

const API_REFERENCE_SHELL = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="description" content="Codebase API reference for projects, builds, deploys, gallery, and credits.">
    <title>Codebase API Reference</title>
    <style>
      html, body, #scalar-root { min-height: 100%; margin: 0; }
      body { background: #060010; color: #f3f3f3; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      .docs-state { box-sizing: border-box; display: grid; min-height: 100vh; place-content: center; padding: 2rem; text-align: center; }
      .docs-state h1 { margin: 0 0 .5rem; font-size: 1.5rem; }
      .docs-state p { margin: 0; color: #a3a3a3; }
    </style>
  </head>
  <body data-codebase-api-reference>
    <div id="scalar-root">
      <section class="docs-state" aria-live="polite"><p>Loading Codebase API reference…</p></section>
    </div>
    <script src="${SCALAR_BUNDLE_PATH}"></script>
    <script>
      (async () => {
        const mount = document.getElementById('scalar-root');
        const removeExternalResources = () => {
          document
            .querySelectorAll('a[href], link[href], script[src], img[src]')
            .forEach((node) => {
              const reference = node.getAttribute('href') || node.getAttribute('src');
              try {
                if (new URL(reference, location.href).origin !== location.origin) {
                  node.remove();
                }
              } catch {
                node.remove();
              }
            });
        };
        const promoObserver = new MutationObserver(removeExternalResources);
        promoObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['href', 'src'],
          childList: true,
          subtree: true,
        });
        try {
          const response = await fetch('${API_DOCS_JSON}', {
            headers: { accept: 'application/json' },
          });
          if (!response.ok) throw new Error('OpenAPI spec unavailable');
          await response.body?.cancel();
          mount.replaceChildren();
          window.Scalar.createApiReference(mount, {
            url: '${API_DOCS_JSON}',
            theme: 'kepler',
            layout: 'modern',
            favicon: '/favicon.svg',
            showSidebar: true,
            hideClientButton: true,
            hideDownloadButton: false,
            withDefaultFonts: false,
            proxyUrl: '',
            agent: { disabled: true },
            mcp: { disabled: true },
            defaultHttpClient: { targetKey: 'shell', clientKey: 'curl' },
            authentication: { preferredSecurityScheme: 'ApiKeyAuth' },
          });
          removeExternalResources();
        } catch {
          mount.innerHTML =
            '<section class="docs-state" role="alert"><h1>Codebase API</h1><p>The API specification is temporarily unavailable. Please try again shortly.</p></section>';
        }
      })();
    </script>
  </body>
</html>`;

// Node surfaces connection faults as a `cause` chain under fetch's TypeError,
// so the useful errno (ECONNREFUSED, ECONNRESET, UND_ERR_*) is two levels down.
function failureReason(error: unknown): string {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  if (error instanceof Error && error.name) return error.name;
  return 'unknown';
}

function unavailableResponse(reason: string) {
  // `reason` is a coarse errno or a fixed guard label — never a message that
  // could carry request data. It ships in the body because /api-docs/ is
  // proxied through Next, so its failures are otherwise invisible from outside
  // the host.
  console.error('[api-docs] backend proxy unavailable', { reason });
  return Response.json(
    { ...UNAVAILABLE_BODY, reason },
    {
      status: 503,
      headers: { 'cache-control': 'no-store' },
    },
  );
}

function httpBase(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    const base = new URL(raw);
    return base.protocol === 'http:' || base.protocol === 'https:' ? base : null;
  } catch {
    return null;
  }
}

function publicApiTarget(url: URL): URL | null {
  // First usable http(s) base wins. The committed .env.production carries
  // NEXT_PUBLIC_API_BASE_URL as dotenvx ciphertext ("encrypted:…"), which the
  // build inlines verbatim, so it must not short-circuit the app-origin
  // default. Never derive a destination from the request's Host, which an
  // attacker controls: the edge owns /api on every host and forwards it to the
  // backend on app01, so a standby frontend with no local backend still serves
  // the spec.
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '');
  const base =
    httpBase(process.env.NEXT_PUBLIC_API_BASE_URL) ??
    httpBase(appUrl ? `${appUrl}/api` : undefined);
  if (!base) return null;
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/${url.pathname.replace(/^\/+/, '')}`;
  base.search = url.search;
  base.hash = '';
  return base;
}

async function proxy(request: Request) {
  const url = new URL(request.url);

  if (url.pathname === '/api-docs') {
    return new Response(null, {
      status: 301,
      headers: { location: API_DOCS_ROOT },
    });
  }

  if (url.pathname === API_DOCS_ROOT) {
    return new Response(API_REFERENCE_SHELL, {
      headers: {
        'cache-control': 'public, max-age=0, must-revalidate',
        'content-type': 'text/html; charset=utf-8',
      },
    });
  }

  if (
    url.pathname !== API_DOCS_JSON &&
    url.pathname !== API_DOCS_ASSETS &&
    !url.pathname.startsWith(`${API_DOCS_ASSETS}/`)
  ) {
    return Response.json(
      { error: 'API documentation resource not found' },
      { status: 404 },
    );
  }

  const backend = new URL(
    process.env.BACKEND_HTTP_BASE || DEFAULT_BACKEND_HTTP_BASE,
  );
  const targets = [
    new URL(`${url.pathname}${url.search}`, backend),
    // Production app02 intentionally runs a cold backend. Its Next process can
    // still reach app01 through the existing edge-owned /api upstream, which
    // strips the first /api segment before forwarding to Express.
    publicApiTarget(url),
  ].filter((target): target is URL => target !== null);
  let lastFailure = 'unknown';

  for (const target of targets) {
    if (target.host === url.host && target.pathname === url.pathname) {
      lastFailure = 'self_loop';
      continue;
    }

    try {
      const res = await fetch(target, {
        method: request.method,
        headers: {
          'accept': request.headers.get('accept') || '*/*',
          'user-agent': request.headers.get('user-agent') || '',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(5000),
      });

      const headers = new Headers();
      res.headers.forEach((value, key) => {
        if (
          ![
            'connection',
            'content-encoding',
            'content-length',
            'keep-alive',
            'transfer-encoding',
          ].includes(key.toLowerCase())
        ) {
          headers.set(key, value);
        }
      });

      return new Response(res.body, {
        status: res.status,
        headers,
      });
    } catch (error) {
      lastFailure = failureReason(error);
    }
  }

  return unavailableResponse(lastFailure);
}

export const GET = proxy;
