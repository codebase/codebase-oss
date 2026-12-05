import { afterEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import { SCALAR_BUNDLE_PATH, SCALAR_VERSION } from '../../../lib/apiDocsConfig';
import { GET } from './route';
import * as routeExports from './route';

const ORIGINAL_ENV = { ...process.env };
const FORBIDDEN_SHELL_MARKERS = /jsdelivr|proxy\.scalar|scalar\.com/i;

function expectPureShell(html: string) {
  const document = new JSDOM(html, {
    url: 'https://codebase.design/api-docs/',
  }).window.document;
  const externalResources = Array.from(
    document.querySelectorAll('a[href], link[href], script[src], img[src]'),
  )
    .map((node) => node.getAttribute('href') || node.getAttribute('src'))
    .filter((reference): reference is string => Boolean(reference))
    .filter(
      (reference) =>
        new URL(reference, document.baseURI).origin !==
        new URL(document.baseURI).origin,
    );

  expect(html).not.toMatch(FORBIDDEN_SHELL_MARKERS);
  expect(externalResources).toEqual([]);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  process.env = { ...ORIGINAL_ENV };
  delete process.env.NEXT_PUBLIC_APP_URL;
});

describe('api-docs route', () => {
  it('exports only supported Next route fields', () => {
    expect(Object.keys(routeExports)).toEqual(['GET']);
  });

  it('serves an owned shell with the exact-pinned self-hosted Scalar bundle', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new Request('https://codebase.design/api-docs/'),
    );
    const html = await response.text();
    const packageJson = JSON.parse(
      readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(
      'text/html; charset=utf-8',
    );
    expect(html).toContain('data-codebase-api-reference');
    expect(html).toContain(`src="${SCALAR_BUNDLE_PATH}"`);
    expect(html).toContain("url: '/api-docs/json'");
    expect(html).toContain("favicon: '/favicon.svg'");
    expect(html).toContain('hideClientButton: true');
    expect(html).toContain('hideDownloadButton: false');
    expect(html).toContain('withDefaultFonts: false');
    expect(html).toContain("proxyUrl: ''");
    expect(html).toContain('new MutationObserver(removeExternalResources)');
    expect(html).toContain('The API specification is temporarily unavailable.');
    expectPureShell(html);
    expect(packageJson.dependencies['@scalar/api-reference']).toBe(
      SCALAR_VERSION,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects external resource nodes and forbidden shell markers', async () => {
    const response = await GET(
      new Request('https://codebase.design/api-docs/'),
    );
    const html = await response.text();

    expect(() =>
      expectPureShell(`${html}<a href="https://docs.example.com">Docs</a>`),
    ).toThrow();

    for (const marker of ['jsdelivr', 'proxy.scalar', 'scalar.com']) {
      expect(() => expectPureShell(`${html}<!-- ${marker} -->`)).toThrow();
    }
  });

  it('uses the server-only backend origin and strips decompression headers', async () => {
    process.env.BACKEND_HTTP_BASE = 'http://backend.internal:3001';
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://codebase.design';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"openapi":"3.1.0"}', {
        status: 200,
        headers: {
          'connection': 'keep-alive',
          'content-encoding': 'gzip',
          'content-length': '999',
          'content-type': 'application/json',
        },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');

    const response = await GET(
      new Request('https://codebase.design/api-docs/json?format=openapi'),
    );

    expect(fetchMock).toHaveBeenCalledWith(
      new URL('http://backend.internal:3001/api-docs/json?format=openapi'),
      expect.objectContaining({
        method: 'GET',
        redirect: 'follow',
        signal: expect.any(AbortSignal),
      }),
    );
    expect(timeoutSpy).toHaveBeenCalledWith(5000);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('content-length')).toBeNull();
    expect(response.headers.get('connection')).toBeNull();
    expect(await response.json()).toEqual({ openapi: '3.1.0' });
  });

  it('returns no-store JSON naming the errno when the backend is unavailable', async () => {
    process.env.BACKEND_HTTP_BASE = 'http://127.0.0.1:3001';
    // Shaped like a real Node fetch failure: the errno hides under `cause`.
    const failure = new TypeError('fetch failed');
    (failure as { cause?: unknown }).cause = Object.assign(
      new Error('connect ECONNREFUSED 127.0.0.1:3001'),
      { code: 'ECONNREFUSED' },
    );
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(failure));

    const response = await GET(
      new Request('https://codebase.design/api-docs/json'),
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: 'API documentation backend unavailable',
      reason: 'ECONNREFUSED',
    });
  });

  it('falls back through the public API upstream when the local backend is cold', async () => {
    process.env.BACKEND_HTTP_BASE = 'http://127.0.0.1:3001';
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://codebase.design/api';
    const localFailure = new TypeError('fetch failed');
    (localFailure as { cause?: unknown }).cause = Object.assign(
      new Error('connect ECONNREFUSED 127.0.0.1:3001'),
      { code: 'ECONNREFUSED' },
    );
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(localFailure)
      .mockResolvedValueOnce(new Response('{"openapi":"3.1.0"}', {
        headers: { 'content-type': 'application/json' },
      }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new Request('https://codebase.design/api-docs/json'),
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      new URL('http://127.0.0.1:3001/api-docs/json'),
      expect.any(Object),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      new URL('https://codebase.design/api/api-docs/json'),
      expect.any(Object),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ openapi: '3.1.0' });
  });

  it('defaults the fallback to the configured app origin, never the request host', async () => {
    // Production never set NEXT_PUBLIC_API_BASE_URL; app02 runs a cold backend
    // and answered 503 for every request until the app origin became the default.
    process.env.BACKEND_HTTP_BASE = 'http://127.0.0.1:3001';
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://codebase.design/';
    const localFailure = new TypeError('fetch failed');
    (localFailure as { cause?: unknown }).cause = Object.assign(
      new Error('connect ECONNREFUSED 127.0.0.1:3001'),
      { code: 'ECONNREFUSED' },
    );
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(localFailure)
      .mockResolvedValueOnce(new Response('{"openapi":"3.1.0"}', {
        headers: { 'content-type': 'application/json' },
      }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new Request('https://attacker.example/api-docs/json?x=1'),
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      new URL('https://codebase.design/api/api-docs/json?x=1'),
      expect.any(Object),
    );
    expect(fetchMock).not.toHaveBeenCalledWith(expect.objectContaining({ host: 'attacker.example' }), expect.anything());
    expect(response.status).toBe(200);
  });

  it('skips an inlined dotenvx ciphertext and falls back to the app origin', async () => {
    // Production's committed .env.production holds this value encrypted; the
    // build inlines the ciphertext, which used to disable the fallback.
    process.env.BACKEND_HTTP_BASE = 'http://127.0.0.1:3001';
    process.env.NEXT_PUBLIC_API_BASE_URL = 'encrypted:BGw92m69Bmu62s2vAMvB6itHvrFi7ov2YmLEHSRw';
    process.env.NEXT_PUBLIC_APP_URL = 'https://codebase.design';
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }))
      .mockResolvedValueOnce(new Response('{"openapi":"3.1.0"}', { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(new Request('https://codebase.design/api-docs/json'));

    expect(fetchMock).toHaveBeenNthCalledWith(2, new URL('https://codebase.design/api/api-docs/json'), expect.any(Object));
    expect(response.status).toBe(200);
  });

  it('reports an unknown reason rather than throwing on an opaque failure', async () => {
    process.env.BACKEND_HTTP_BASE = 'http://127.0.0.1:3001';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue('nope'));

    const response = await GET(
      new Request('https://codebase.design/api-docs/json'),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: 'API documentation backend unavailable',
      reason: 'unknown',
    });
  });

  it('retains the backend proxy for api-docs brand assets', async () => {
    process.env.BACKEND_HTTP_BASE = 'http://backend.internal:3001';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('<svg />', {
        headers: { 'content-type': 'image/svg+xml' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new Request('https://codebase.design/api-docs/assets/logo.svg'),
    );

    expect(fetchMock).toHaveBeenCalledWith(
      new URL('http://backend.internal:3001/api-docs/assets/logo.svg'),
      expect.any(Object),
    );
    expect(response.status).toBe(200);
  });

  it('skips a self-looping backend target and uses the public API upstream', async () => {
    process.env.BACKEND_HTTP_BASE = 'https://codebase.design';
    process.env.NEXT_PUBLIC_API_BASE_URL = 'https://codebase.design/api';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"openapi":"3.1.0"}', {
        headers: { 'content-type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new Request('https://codebase.design/api-docs/json'),
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      new URL('https://codebase.design/api/api-docs/json'),
      expect.any(Object),
    );
  });

  it('does not derive a fallback destination from an untrusted request host', async () => {
    process.env.BACKEND_HTTP_BASE = 'http://127.0.0.1:3001';
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const response = await GET(
      new Request('https://attacker.example/api-docs/json'),
    );

    expect(response.status).toBe(503);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalledWith(
      expect.objectContaining({ host: 'attacker.example' }),
      expect.anything(),
    );
  });

  it('keeps the trailing-slash redirect local to the app', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new Request('https://codebase.design/api-docs'),
    );

    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('/api-docs/');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not proxy arbitrary api-docs paths', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await GET(
      new Request('https://codebase.design/api-docs/unowned-page'),
    );

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
