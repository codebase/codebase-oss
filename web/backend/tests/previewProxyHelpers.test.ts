import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import {
  buildPlaceholderScript,
  buildPreviewErrorCaptureScript,
  buildPreviewStorageScopeScript,
  getProxyTargetPath,
  hasProxyRequestBody,
  injectPreviewErrorCapture,
  PREVIEW_CACHE_CONTROL,
  previewAppRouteRedirectFromReferer,
  projectIdFromPreviewCookie,
  projectIdFromPreviewReferer,
  rewritePreviewHtmlAssetUrls,
  rewritePreviewDocumentAssetUrls,
  rewritePreviewLinkHeader,
  rewritePreviewLocationHeader,
  rewriteNextActionRedirectHeader,
  rewriteNextPreviewRedirectPayload,
  shouldInjectPreviewHtml,
  shouldRestartPreviewAfterProxyError,
  shouldRewritePreviewTextAsset,
  sanitizePreviewRequestHeaders,
  sanitizePreviewResponseHeaders,
} from '../routes/preview/proxyHelpers.js';

class MemoryStorage {
  private readonly values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string) {
    return this.values.get(String(key)) ?? null;
  }

  setItem(key: string, value: string) {
    this.values.set(String(key), String(value));
  }

  removeItem(key: string) {
    this.values.delete(String(key));
  }

  clear() {
    this.values.clear();
  }
}

/**
 * Run the injected error-capture script against a minimal window and return
 * the console.error hook it installed plus everything it posted to the parent.
 */
function installErrorCapture() {
  const posted: Array<{ type: string; errors: Array<{ type: string; message: string }> }> = [];
  const original: unknown[][] = [];
  const window: Record<string, unknown> = {
    parent: { postMessage: (msg: (typeof posted)[number]) => posted.push(msg) },
    addEventListener() {},
    location: { pathname: '/preview/p1/', href: 'http://preview.test/preview/p1/', hostname: 'preview.test', origin: 'http://preview.test' },
    document: { addEventListener() {} },
    history: { pushState() {}, replaceState() {} },
    XMLHttpRequest: { prototype: { open() {} } },
    console: { error: (...args: unknown[]) => { original.push(args); } },
  };
  window.window = window;
  const source = buildPreviewErrorCaptureScript('app-token')
    .replace(/^<script[^>]*>/, '')
    .replace(/<\/script>$/, '');
  runInNewContext(source, window);
  return { consoleError: (window.console as { error: (...args: unknown[]) => void }).error, posted, original };
}

function installScopedStorage(projectId: string, localStorage: MemoryStorage, sessionStorage: MemoryStorage) {
  const window = {
    Proxy,
    Storage: MemoryStorage,
    localStorage,
    sessionStorage,
  } as unknown as Window & typeof globalThis;
  const source = buildPreviewStorageScopeScript(projectId)
    .replace(/^<script[^>]*>/, '')
    .replace(/<\/script>$/, '');
  runInNewContext(source, { window });
  return window;
}

describe('preview proxy helpers', () => {
  it('proxies every HTTP method for generated app routes and server actions', () => {
    const projectsSource = readFileSync(
      fileURLToPath(new URL('../routes/projects.js', import.meta.url)),
      'utf8',
    );

    expect(projectsSource).toContain("router.all('/preview/:projectId',");
    expect(projectsSource).toContain("router.all('/preview/:projectId/*',");
    expect(projectsSource).not.toContain("router.get('/preview/:projectId',");
    expect(projectsSource).not.toContain("router.get('/preview/:projectId/*',");
  });

  it('prevents edge HTML transformations that would invalidate hydration', () => {
    expect(PREVIEW_CACHE_CONTROL).toContain('no-transform');
    expect(PREVIEW_CACHE_CONTROL).toContain('no-store');
  });

  it('proxies root preview requests to / and preserves query strings', () => {
    expect(getProxyTargetPath({ params: { filePath: '' }, url: '/preview/p1/?t=1' })).toBe('/?t=1');
  });

  it('preserves the preview prefix for Next servers compiled with that base path', () => {
    expect(getProxyTargetPath({
      params: { filePath: '' },
      originalUrl: '/preview/p1/?t=1',
      url: '/preview/p1/?t=1',
    }, '/preview/p1')).toBe('/preview/p1/?t=1');
    expect(getProxyTargetPath({
      params: { filePath: '_next/static/app.js' },
      originalUrl: '/preview/p1/_next/static/app.js?v=2',
      url: '/preview/p1/_next/static/app.js?v=2',
    }, '/preview/p1')).toBe('/preview/p1/_next/static/app.js?v=2');
  });

  it('proxies nested preview paths without adding duplicate slashes', () => {
    expect(getProxyTargetPath({ params: { filePath: '/_next/static/app.js' }, url: '/preview/p1/_next/static/app.js?v=2' })).toBe('/_next/static/app.js?v=2');
  });

  it('recovers an asset path when an async preview lookup clears the wildcard', () => {
    expect(getProxyTargetPath({
      params: { filePath: '' },
      originalUrl: '/preview/p1/src/main.js?v=2',
      url: '/preview/p1/src/main.js?v=2',
    })).toBe('/src/main.js?v=2');
  });

  it('does not forward parsed empty bodies on GET requests', () => {
    expect(hasProxyRequestBody({ method: 'GET', body: {} })).toBe(false);
    expect(hasProxyRequestBody({ method: 'HEAD', body: { ignored: true } })).toBe(false);
    expect(hasProxyRequestBody({ method: 'POST', body: {} })).toBe(false);
    expect(hasProxyRequestBody({ method: 'POST', body: { ok: true } })).toBe(true);
  });

  it('does not kill a live preview for transient hot-reload socket resets', () => {
    expect(shouldRestartPreviewAfterProxyError({ code: 'ECONNRESET' })).toBe(false);
    expect(shouldRestartPreviewAfterProxyError({ message: 'socket hang up' })).toBe(false);
    expect(shouldRestartPreviewAfterProxyError({ code: 'ETIMEDOUT' })).toBe(false);
    expect(shouldRestartPreviewAfterProxyError({ code: 'ECONNREFUSED' })).toBe(true);
  });

  it('extracts the preview project id from root and API preview referers', () => {
    expect(projectIdFromPreviewReferer('http://localhost:3001/preview/e7cc1b90/')).toBe('e7cc1b90');
    expect(projectIdFromPreviewReferer('https://codebase.design/api/preview/e7cc1b90/_next/app.js')).toBe('e7cc1b90');
  });

  it('extracts the last preview project id from cookies', () => {
    expect(projectIdFromPreviewCookie('theme=dark; codebase-preview-project=71acad0d; other=1')).toBe('71acad0d');
    expect(projectIdFromPreviewCookie('codebase-preview-project=project%20with%20space')).toBe('project with space');
    expect(projectIdFromPreviewCookie('theme=dark')).toBeNull();
  });

  it('redirects absolute app routes back under the preview project prefix', () => {
    const req = {
      originalUrl: '/video/v003?from=grid',
      get(name: string) {
        return name === 'referer' ? 'http://localhost:3001/preview/71acad0d/' : undefined;
      },
    };

    expect(previewAppRouteRedirectFromReferer(req)).toBe('/preview/71acad0d/video/v003?from=grid');
  });

  it('redirects stale bare app routes from the last preview project cookie', () => {
    const req = {
      originalUrl: '/video/v003',
      get(name: string) {
        return name === 'cookie' ? 'codebase-preview-project=71acad0d' : undefined;
      },
    };

    expect(previewAppRouteRedirectFromReferer(req)).toBe('/preview/71acad0d/video/v003');
  });

  it('does not redirect preview-internal or non-preview-referer requests', () => {
    expect(previewAppRouteRedirectFromReferer({
      originalUrl: '/preview/71acad0d/video/v003',
      get: () => 'http://localhost:3001/preview/71acad0d/',
    })).toBeNull();
    expect(previewAppRouteRedirectFromReferer({
      originalUrl: '/video/v003',
      get: () => 'http://localhost:3000/workspace/x',
    })).toBeNull();
  });

  it('does not redirect backend routes even with preview context', () => {
    expect(previewAppRouteRedirectFromReferer({
      originalUrl: '/project/abc/export',
      get: () => 'http://localhost:3001/preview/71acad0d/',
    })).toBeNull();
    expect(previewAppRouteRedirectFromReferer({
      originalUrl: '/api/health',
      get: () => 'codebase-preview-project=71acad0d',
    })).toBeNull();
  });

  it('rewrites generated app redirects back under the preview prefix', () => {
    const req = {
      protocol: 'http',
      originalUrl: '/preview/71acad0d/',
      get(name: string) {
        return name === 'host' ? 'localhost:3000' : undefined;
      },
    };

    expect(rewritePreviewLocationHeader('/dashboard', '71acad0d', req)).toBe('/preview/71acad0d/dashboard');
    expect(rewritePreviewLocationHeader('http://127.0.0.1:9004/login?next=%2Fdashboard', '71acad0d', req)).toBe('/preview/71acad0d/login?next=%2Fdashboard');
    expect(rewritePreviewLocationHeader('https://example.com/oauth', '71acad0d', req)).toBe('https://example.com/oauth');
    expect(rewritePreviewLocationHeader('/preview/71acad0d/dashboard', '71acad0d', req)).toBe('/preview/71acad0d/dashboard');
  });

  it('rewrites Next server-action redirects and preserves the navigation mode', () => {
    const req = {
      protocol: 'https',
      originalUrl: '/preview/71acad0d/login',
      get(name: string) {
        return name === 'host' ? 'dev.codebase.design' : undefined;
      },
    };

    expect(rewriteNextActionRedirectHeader('/dashboard;push', '71acad0d', req))
      .toBe('/preview/71acad0d/dashboard;push');
    expect(rewriteNextActionRedirectHeader('/login?next=%2Fusage;replace', '71acad0d', req))
      .toBe('/preview/71acad0d/login?next=%2Fusage;replace');
    expect(rewriteNextActionRedirectHeader('/preview/71acad0d/team;push', '71acad0d', req))
      .toBe('/preview/71acad0d/team;push');
  });

  it('rewrites Next soft redirects embedded in RSC documents', () => {
    const html = [
      '<template data-dgst="NEXT_REDIRECT;replace;/login;307;"></template>',
      '<script>self.__next_f.push([1,"NEXT_REDIRECT;push;/dashboard?tab=usage;308;"])</script>',
      '<script>self.__next_f.push([1,"NEXT_REDIRECT;replace;/preview/71acad0d/team;307;"])</script>',
      '<p>NEXT_REDIRECT;replace;https://example.com/oauth;307;</p>',
    ].join('');

    const rewritten = rewriteNextPreviewRedirectPayload(html, '71acad0d');
    expect(rewritten).toContain('NEXT_REDIRECT;replace;/preview/71acad0d/login;307;');
    expect(rewritten).toContain('NEXT_REDIRECT;push;/preview/71acad0d/dashboard?tab=usage;308;');
    expect(rewritten).toContain('NEXT_REDIRECT;replace;/preview/71acad0d/team;307;');
    expect(rewritten).toContain('NEXT_REDIRECT;replace;https://example.com/oauth;307;');
    expect(rewriteNextPreviewRedirectPayload(rewritten, '71acad0d')).toBe(rewritten);
  });

  it('rewrites Next font preloads in response Link headers', () => {
    expect(rewritePreviewLinkHeader(
      '</_next/static/media/inter.woff2>; rel=preload; as="font", </assets/app.css>; rel=preload',
      '71acad0d',
    )).toBe(
      '</preview/71acad0d/_next/static/media/inter.woff2>; rel=preload; as="font", </preview/71acad0d/assets/app.css>; rel=preload',
    );
    expect(rewritePreviewLinkHeader(
      ['</_next/a.js>; rel=preload', '<https://cdn.example.com/font.woff2>; rel=preload'],
      '71acad0d',
    )).toEqual([
      '</preview/71acad0d/_next/a.js>; rel=preload',
      '<https://cdn.example.com/font.woff2>; rel=preload',
    ]);
  });

  it('only injects error capture into unencoded successful HTML responses', () => {
    expect(shouldInjectPreviewHtml(200, { 'content-type': 'text/html; charset=utf-8' })).toBe(true);
    expect(shouldInjectPreviewHtml(404, { 'content-type': 'text/html' })).toBe(false);
    expect(shouldInjectPreviewHtml(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' })).toBe(false);
  });

  it('rewrites unencoded generated JavaScript and CSS asset responses', () => {
    expect(shouldRewritePreviewTextAsset(200, { 'content-type': 'application/javascript; charset=utf-8' })).toBe(true);
    expect(shouldRewritePreviewTextAsset(200, { 'content-type': 'text/css' })).toBe(true);
    expect(shouldRewritePreviewTextAsset(200, { 'content-type': 'application/javascript', 'content-encoding': 'gzip' })).toBe(false);
    expect(shouldRewritePreviewTextAsset(404, { 'content-type': 'application/javascript' })).toBe(false);
  });

  it('rewrites generated Next asset URLs under the preview route', () => {
    const html = '<script src="/_next/static/chunks/app.js"></script><script>self.__next_f.push([1,"/_next/static/css/app.css"])</script>';

    expect(rewritePreviewHtmlAssetUrls(html, '71acad0d')).toBe(
      '<script src="/preview/71acad0d/_next/static/chunks/app.js"></script><script>self.__next_f.push([1,"/preview/71acad0d/_next/static/css/app.css"])</script>',
    );
  });

  it('rewrites Vite dev-server asset URLs under the preview route', () => {
    const html = '<script type="module" src="/@vite/client"></script><script type="module" src="/src/main.js"></script>';

    expect(rewritePreviewHtmlAssetUrls(html, 'c9119ab6')).toBe(
      '<script type="module" src="/preview/c9119ab6/@vite/client"></script><script type="module" src="/preview/c9119ab6/src/main.js"></script>',
    );
  });

  it('rewrites production Vite assets from the public root into the project preview', () => {
    const html = [
      '<script type="module" src="/assets/index-CCEyyg8k.js"></script>',
      '<link rel="stylesheet" href="/assets/index-OYg908IZ.css">',
      '<link rel="icon" href="/favicon.ico">',
    ].join('');

    expect(rewritePreviewHtmlAssetUrls(html, '39331a4d')).toBe([
      '<script type="module" src="/preview/39331a4d/assets/index-CCEyyg8k.js"></script>',
      '<link rel="stylesheet" href="/preview/39331a4d/assets/index-OYg908IZ.css">',
      '<link rel="icon" href="/preview/39331a4d/favicon.ico">',
    ].join(''));
  });

  it('preserves app navigation hrefs so server and client hydration agree', () => {
    const html = [
      '<a href="/dashboard">Dashboard</a>',
      '<a href="/dashboard/sessions?day=1">Sessions</a>',
      '<link rel="icon" href="/favicon.ico">',
      '<img src="/images/hero.webp">',
    ].join('');

    expect(rewritePreviewHtmlAssetUrls(html, '39331a4d')).toBe([
      '<a href="/dashboard">Dashboard</a>',
      '<a href="/dashboard/sessions?day=1">Sessions</a>',
      '<link rel="icon" href="/preview/39331a4d/favicon.ico">',
      '<img src="/preview/39331a4d/images/hero.webp">',
    ].join(''));
  });

  it('preserves Next document attributes and hydration payloads', () => {
    const html = [
      '<img src="images/hero.webp">',
      '<script src="/_next/static/chunks/app.js"></script>',
      '<script>self.__next_f.push([1,"images/hero.webp"])</script>',
    ].join('');

    expect(rewritePreviewDocumentAssetUrls(html, '39331a4d')).toBe(html);
  });

  it('still prefixes non-hydrated preview documents', () => {
    const html = '<script type="module" src="/src/main.js"></script><img src="assets/hero.webp">';

    expect(rewritePreviewDocumentAssetUrls(html, '39331a4d')).toBe(
      '<script type="module" src="/preview/39331a4d/src/main.js"></script><img src="/preview/39331a4d/assets/hero.webp">',
    );
  });

  it('rewrites root-absolute asset references inside generated JavaScript and CSS', () => {
    const generated = [
      'const chunk="/assets/chunk.js";',
      '.hero{background:url(/images/hero.webp)}',
      '@font-face{src:url(/_next/static/media/inter.woff2)}',
      '@font-face{src:url(/node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2)}',
    ].join(' ');

    expect(rewritePreviewHtmlAssetUrls(generated, '39331a4d')).toBe(
      [
        'const chunk="/preview/39331a4d/assets/chunk.js";',
        '.hero{background:url(/preview/39331a4d/images/hero.webp)}',
        '@font-face{src:url(/preview/39331a4d/_next/static/media/inter.woff2)}',
        '@font-face{src:url(/preview/39331a4d/node_modules/@fontsource/inter/files/inter-latin-400-normal.woff2)}',
      ].join(' '),
    );
  });

  it('does not prefix platform APIs or already-prefixed preview URLs', () => {
    const html = '<a href="/api/health">health</a><a href="/preview/p1/">preview</a><a href="/app-api/items">items</a>';

    expect(rewritePreviewHtmlAssetUrls(html, '39331a4d')).toBe(html);
  });

  it('injects the runtime error capture script into proxied HTML once', () => {
    const html = '<html><head><title>x</title><script src="/src/main.js"></script></head><body></body></html>';
    const injected = injectPreviewErrorCapture(html, 'app-token', 'project-one');
    expect(injected).toContain('data-codebase-storage-scope');
    expect(injected).toContain('__codebase_preview__:project-one:');
    expect(injected).toContain('data-codebase-error-capture');
    expect(injected).toContain('history.pushState');
    expect(injected).toContain('window.WebSocket=new Proxy');
    expect(injected).toContain('u.pathname=b+"/"');
    expect(injected).toContain('n.pathname.indexOf("/cdn-cgi/")===0');
    expect(injected.indexOf('data-codebase-storage-scope')).toBeLessThan(injected.indexOf('src="/src/main.js"'));
    expect(injected.indexOf('window.WebSocket=new Proxy')).toBeLessThan(injected.indexOf('</head>'));
    const reinjected = injectPreviewErrorCapture(injected, 'app-token', 'project-one');
    expect(reinjected.match(/data-codebase-storage-scope/g)).toHaveLength(1);
    expect(reinjected.match(/data-codebase-error-capture/g)).toHaveLength(1);
  });

  // Production 2026-10-02 (habit-tracker first builds d3787fb5, 903613d3): the
  // scaffold's store logs `console.error('Store subscriber failed', err)` and
  // the model received "Store subscriber failed {}" — JSON.stringify(Error) is
  // "{}" — so it mis-diagnosed the TDZ twice and shipped the broken page.
  it('forwards console.error Error arguments as name, message and source line', () => {
    const { consoleError, posted, original } = installErrorCapture();
    const err = new ReferenceError("Cannot access 'openCreator' before initialization");
    err.stack = [
      "ReferenceError: Cannot access 'openCreator' before initialization",
      '    at build (http://preview.test/preview/p1/src/pages/home.js:141:67)',
      '    at redraw (http://preview.test/preview/p1/src/pages/home.js:32:35)',
    ].join('\n');

    consoleError('Store subscriber failed', err);

    expect(posted).toHaveLength(1);
    expect(posted[0].errors[0]).toMatchObject({
      type: 'console',
      message: "Store subscriber failed ReferenceError: Cannot access 'openCreator' before initialization (home.js:141)",
    });
    // The page's own console output is untouched.
    expect(original).toEqual([['Store subscriber failed', err]]);
  });

  it('keeps console.error usable for plain objects, cyclic values and strings', () => {
    const { consoleError, posted } = installErrorCapture();
    const cyclic: Record<string, unknown> = { kind: 'node' };
    cyclic.self = cyclic;

    consoleError('Route load failed', { code: 404 }, cyclic, 'done');

    expect(posted[0].errors[0].message).toBe('Route load failed {"code":404} [object Object] done');
  });

  it('isolates browser storage by preview project without exposing unscoped data', () => {
    const nativeLocal = new MemoryStorage();
    const nativeSession = new MemoryStorage();
    nativeLocal.setItem('shared-key', 'legacy-origin-value');

    const projectOne = installScopedStorage('project-one', nativeLocal, nativeSession);
    const projectTwo = installScopedStorage('project-two', nativeLocal, nativeSession);

    projectOne.localStorage.setItem('shared-key', 'one');
    projectTwo.localStorage.setItem('shared-key', 'two');
    projectOne.sessionStorage.setItem('draft', 'session-one');
    projectTwo.sessionStorage.setItem('draft', 'session-two');

    expect(projectOne.localStorage.getItem('shared-key')).toBe('one');
    expect(projectTwo.localStorage.getItem('shared-key')).toBe('two');
    expect(projectOne.sessionStorage.getItem('draft')).toBe('session-one');
    expect(projectTwo.sessionStorage.getItem('draft')).toBe('session-two');
    expect(nativeLocal.getItem('shared-key')).toBe('legacy-origin-value');
    expect(nativeLocal.getItem('__codebase_preview__:project-one:local:shared-key')).toBe('one');
    expect(nativeLocal.getItem('__codebase_preview__:project-two:local:shared-key')).toBe('two');

    const projectOneProperties = projectOne.localStorage as unknown as Record<string, string>;
    projectOneProperties.extra = 'property-value';
    expect(projectOneProperties.extra).toBe('property-value');
    expect(projectOne.localStorage.length).toBe(2);
    expect(new Set([projectOne.localStorage.key(0), projectOne.localStorage.key(1)])).toEqual(
      new Set(['shared-key', 'extra']),
    );
    expect(Object.keys(projectOne.localStorage)).toEqual(expect.arrayContaining(['shared-key', 'extra']));

    projectOne.localStorage.clear();
    expect(projectOne.localStorage.length).toBe(0);
    expect(projectTwo.localStorage.getItem('shared-key')).toBe('two');
    expect(nativeLocal.getItem('shared-key')).toBe('legacy-origin-value');
  });

  it('waits until after window load before enhancing image placeholders', () => {
    const script = buildPlaceholderScript('project-1');

    expect(script).toContain("window.addEventListener('load',start,{once:true})");
    expect(script).toContain('setTimeout(function(){');
    expect(script).toContain('},250)');
    expect(script).toContain("value.indexOf('public/')===0?'/'+value.slice(7):value");
    expect(script).not.toContain("document.addEventListener('DOMContentLoaded',scan)");
  });

  it('bounds placeholder copy so generated cards cannot overflow', () => {
    const script = buildPlaceholderScript('project-1');

    expect(script).toContain("var title=short(label||'Image placeholder',36)");
    expect(script).toContain("var body=short(prompt||'Add an image to complete this section',58)");
  });

});

describe('preview proxy header isolation (launch T0.1)', () => {
  it('never forwards the viewer credentials into the untrusted container', () => {
    const forwarded = sanitizePreviewRequestHeaders({
      host: 'api.codebase.design',
      cookie: 'codebase-session=SECRET; codebase-preview-project=p1; next-auth.session-token=X',
      authorization: 'Bearer SECRET',
      'x-api-key': 'ck_live_SECRET',
      'x-admin-token': 'SECRET',
      'x-codebase-session': 'SECRET',
      'accept-encoding': 'gzip',
      accept: 'text/html',
      'user-agent': 'Mozilla/5.0',
      'accept-language': 'en',
      'content-type': 'application/json',
      'content-length': '12',
      'x-forwarded-for': '203.0.113.9',
    }, 4321);

    for (const banned of ['cookie', 'authorization', 'x-api-key', 'x-admin-token', 'x-codebase-session', 'accept-encoding', 'x-forwarded-for']) {
      expect(forwarded[banned], banned).toBeUndefined();
    }
    expect(forwarded.host).toBe('127.0.0.1:4321');
    expect(forwarded.accept).toBe('text/html');
    expect(forwarded['content-type']).toBe('application/json');
    expect(forwarded['content-length']).toBe('12');
    expect(forwarded['user-agent']).toBe('Mozilla/5.0');
  });

  it('strips cookie-setting and framing-control headers from the untrusted response', () => {
    const headers = sanitizePreviewResponseHeaders({
      'content-type': 'text/html',
      'set-cookie': ['codebase-session=attacker; Domain=.codebase.design; Path=/'],
      'set-cookie2': 'x=y',
      'content-security-policy': "script-src 'unsafe-inline' https://evil.example",
      'strict-transport-security': 'max-age=0',
      'x-frame-options': 'ALLOWALL',
      location: '/next',
      'x-custom-app-header': 'fine',
    });
    for (const banned of ['set-cookie', 'set-cookie2', 'content-security-policy', 'strict-transport-security', 'x-frame-options']) {
      expect(headers[banned], banned).toBeUndefined();
    }
    expect(headers['content-type']).toBe('text/html');
    expect(headers.location).toBe('/next');
    expect(headers['x-custom-app-header']).toBe('fine');
  });
});
