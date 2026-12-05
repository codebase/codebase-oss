// @ts-check
/**
 * Tiny hash-based router.
 *
 * We use hashes (#/path) because the preview is served from a static file
 * server that doesn't know about app routes. History API routing requires
 * a server-side rewrite we can't rely on in the sandbox.
 *
 *   const router = createRouter({
 *     '/': () => import('./pages/home.js'),
 *     '/about': () => import('./pages/about.js'),
 *   });
 *   router.start(document.getElementById('app'));
 */

/**
 * @typedef {(container: HTMLElement, ctx: { path: string }) => void | (() => void)} PageRender
 *   Page render function. Return value, if a function, is called as the
 *   page's disposer when the route changes (use it to unsubscribe stores).
 *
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

  /** @returns {string} */
  const getPath = () => {
    const raw = window.location.hash.slice(1) || '/';
    return raw.split('?')[0] || '/';
  };

  /** @param {string} path */
  const updateActiveLinks = (path) => {
    document.querySelectorAll('[href^="#/"]').forEach((a) => {
      const href = a.getAttribute('href');
      if (!href) return;
      const target = href.slice(1);
      a.classList.toggle('is-active', target === path);
    });
  };

  const resolve = async () => {
    if (!container) return;
    const path = getPath();
    const loader = routes[path] || notFound;
    if (!loader) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const heading = document.createElement('h2');
      heading.textContent = 'Not found';
      const detail = document.createElement('p');
      detail.textContent = `No route for ${path}`;
      empty.append(heading, detail);
      container.replaceChildren(empty);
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
      const result = render(container, { path });
      if (typeof result === 'function') disposePrev = result;

      updateActiveLinks(path);
      container.scrollTop = 0;
      container.dispatchEvent(new CustomEvent('route:entered', { detail: { path } }));
    } catch (err) {
      console.error('Route load failed', err);
      const message = err instanceof Error ? err.message : String(err);
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const heading = document.createElement('h2');
      heading.textContent = 'Error loading page';
      const detail = document.createElement('pre');
      detail.textContent = message;
      empty.append(heading, detail);
      container.replaceChildren(empty);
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
