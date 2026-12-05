// @ts-check
/** Hash router for static previews. */

/**
 * @typedef {(container: HTMLElement, ctx: { path: string, query: URLSearchParams, params: Record<string, string> }) => void | (() => void)} PageRender
 * @typedef {{ default: PageRender } | { render: PageRender }} PageModule
 *
 * @typedef {() => Promise<PageModule>} PageLoader
 *
 * @typedef {Record<string, PageLoader>} RouteTable
 *
 * @typedef {object} Router
 * @property {(container: HTMLElement) => void} start
 * @property {(path: string) => void} go
 */

/**
 * @param {RouteTable} routes
 * @param {{ notFound?: PageLoader }} [opts]
 * @returns {Router}
 */
export function createRouter(routes, { notFound } = {}) {
  /** @type {HTMLElement | null} */
  let container = null;
  /** @type {(() => void) | null} */
  let disposePrev = null;

  /** @returns {{ path: string, query: URLSearchParams }} */
  const getLocation = () => {
    const raw = window.location.hash.slice(1) || '/';
    const [path = '/', query = ''] = raw.split('?', 2);
    return {
      path: path || '/',
      query: new URLSearchParams(query),
    };
  };

  /** @param {string} path */
  const updateActiveLinks = (path) => {
    document.querySelectorAll('[href^="#/"]').forEach((a) => {
      const href = a.getAttribute('href');
      if (!href) return;
      const target = href.slice(1);
      const active = target === path || (target !== '/' && path.startsWith(`${target}/`));
      a.classList.toggle('is-active', active);
    });
  };

  const resolve = async () => {
    if (!container) return;
    const { path, query } = getLocation();
    const match = resolveRouteMatch(routes, path);
    const loader = match?.loader || notFound;
    if (!loader) {
      container.innerHTML = '<div class="empty-state"><h2>Not found</h2><p>No route for ' + path + '</p></div>';
      return;
    }

    container.dispatchEvent(new CustomEvent('route:beforeleave', { detail: { path } }));
    if (typeof disposePrev === 'function') {
      try { disposePrev(); } catch { /* swallow */ }
    }
    disposePrev = null;

    container.setAttribute('aria-busy', 'true');
    try {
      const mod = await loader();
      /** @type {PageRender | undefined} */
      const render = /** @type {any} */ (mod).default || /** @type {any} */ (mod).render;
      if (typeof render !== 'function') {
        throw new Error('Route module has no default export or render() function');
      }
      container.replaceChildren();
      const result = render(container, { path, query, params: match?.params || {} });
      if (typeof result === 'function') disposePrev = result;

      updateActiveLinks(path);
      container.scrollTop = 0;
      container.dispatchEvent(new CustomEvent('route:entered', { detail: { path } }));
    } catch (err) {
      console.error('Route load failed', err);
      const message = err instanceof Error ? err.message : String(err);
      container.innerHTML = '<div class="empty-state"><h2>Error loading page</h2><pre>' + message + '</pre></div>';
    } finally {
      container.removeAttribute('aria-busy');
    }
  };

  return {
    start(containerEl) {
      container = containerEl;
      window.addEventListener('hashchange', resolve);
      resolve();
    },
    go(path) {
      window.location.hash = path.startsWith('#') ? path : '#' + path;
    },
  };
}

/** @param {RouteTable} routes @param {string} path @returns {PageLoader | undefined} */
export function resolveRouteLoader(routes, path) {
  return resolveRouteMatch(routes, path)?.loader;
}

/**
 * @param {RouteTable} routes @param {string} path
 * @returns {{ loader: PageLoader, params: Record<string, string> } | undefined}
 */
export function resolveRouteMatch(routes, path) {
  if (routes[path]) return { loader: routes[path], params: {} };

  const pathParts = path.split('/');
  for (const [pattern, loader] of Object.entries(routes)) {
    if (!pattern.includes(':')) continue;
    const patternParts = pattern.split('/');
    if (patternParts.length !== pathParts.length) continue;
    /** @type {Record<string, string>} */
    const params = {};
    let matched = true;
    for (let index = 0; index < patternParts.length; index += 1) {
      const patternPart = patternParts[index];
      const pathPart = pathParts[index];
      if (patternPart.startsWith(':')) {
        if (!pathPart) { matched = false; break; }
        try { params[patternPart.slice(1)] = decodeURIComponent(pathPart); }
        catch { matched = false; break; }
      } else if (patternPart !== pathPart) {
        matched = false;
        break;
      }
    }
    if (matched) return { loader, params };
  }

  let candidate = path;
  while (candidate.lastIndexOf('/') > 0) {
    candidate = candidate.slice(0, candidate.lastIndexOf('/'));
    if (routes[candidate]) return { loader: routes[candidate], params: {} };
  }

  return undefined;
}
