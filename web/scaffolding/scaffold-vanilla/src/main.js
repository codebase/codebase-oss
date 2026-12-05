// @ts-check
/**
 * Entry point. App identity and route descriptors are the single source of
 * truth for routing plus desktop/mobile navigation.
 */

import { createRouter } from './router.js';
import { initTheme } from './theme.js';
import { initAppShell } from './app-shell.js';

/**
 * @typedef {object} AppPage
 * @property {string} path
 * @property {string} label
 * @property {boolean} [nav] Set false for detail/edit routes that should not appear in primary navigation.
 * @property {() => Promise<{ default: import('./router.js').PageRender }>} load
 */

const appConfig = {
  name: 'Starter',
  title: 'Starter',
  description: 'A new project.',
  /** @type {AppPage[]} */
  pages: [
    { path: '/', label: 'Overview', load: () => import('./pages/home.js') },
    { path: '/counter', label: 'Counter', load: () => import('./pages/counter.js') },
    { path: '/settings', label: 'Settings', load: () => import('./pages/settings.js') },
  ],
};

/** @type {import('./router.js').RouteTable} */
const routes = Object.fromEntries(appConfig.pages.map((page) => [page.path, page.load]));

const app = /** @type {HTMLElement | null} */ (document.getElementById('app'));
if (!app) throw new Error('Missing <main id="app"> container');

initAppShell(appConfig);
const router = createRouter(routes);
router.start(app);
initTheme();

// Expose the router for easy console debugging.
/** @type {any} */ (window).__router = router;
