// @ts-check
/**
 * Entry point. Boots the router against <main id="app"> and wires
 * the theme toggle. Routes: overview, analytics, settings.
 */

import { createRouter } from './router.js';
import { initTheme } from './theme.js';

/** @type {import('./router.js').RouteTable} */
const routes = {
  '/':          () => import('./pages/overview.js'),
  '/overview':  () => import('./pages/overview.js'),
  '/analytics': () => import('./pages/analytics.js'),
  '/settings':  () => import('./pages/settings.js'),
};

const app = /** @type {HTMLElement | null} */ (document.getElementById('app'));
if (!app) throw new Error('Missing <main id="app"> container');

const router = createRouter(routes);
router.start(app);
initTheme();

const sidebar = document.getElementById('dashboard-sidebar');
const menuButton = document.getElementById('mobile-menu');
const sidebarOverlay = document.getElementById('sidebar-overlay');

function setMobileNavigation(open) {
  sidebar?.classList.toggle('is-open', open);
  sidebarOverlay?.classList.toggle('is-visible', open);
  menuButton?.setAttribute('aria-expanded', String(open));
  menuButton?.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
}

menuButton?.addEventListener('click', () => {
  setMobileNavigation(!sidebar?.classList.contains('is-open'));
});
sidebarOverlay?.addEventListener('click', () => setMobileNavigation(false));
sidebar?.querySelectorAll('.sidebar__link').forEach((link) => {
  link.addEventListener('click', () => setMobileNavigation(false));
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') setMobileNavigation(false);
});

// Expose the router for easy console debugging.
/** @type {any} */ (window).__router = router;
