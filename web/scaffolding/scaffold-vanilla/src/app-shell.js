// @ts-check

/**
 * @typedef {object} ShellPage
 * @property {string} path
 * @property {string} label
 * @property {boolean} [nav]
 */

/**
 * Build the shared app identity and navigation from one page configuration.
 * @param {{name: string, title: string, description: string, pages: ShellPage[]}} config
 */
export function initAppShell(config) {
  const brand = document.getElementById('app-brand');
  const desktopNav = document.getElementById('desktop-nav');
  const mobileNav = document.getElementById('mobile-nav');
  const navToggle = document.getElementById('nav-toggle');
  const description = document.querySelector('meta[name="description"]');

  if (!brand || !desktopNav || !mobileNav || !navToggle) {
    throw new Error('Missing application shell elements');
  }

  brand.textContent = config.name;
  document.title = config.title;
  description?.setAttribute('content', config.description);

  const createLink = (/** @type {ShellPage} */ page) => {
    const link = document.createElement('a');
    link.href = `#${page.path}`;
    link.textContent = page.label;
    return link;
  };
  const navigationPages = visibleNavigationPages(config.pages);
  desktopNav.replaceChildren(...navigationPages.map(createLink));
  mobileNav.replaceChildren(...navigationPages.map(createLink));

  /** @param {boolean} open */
  const setMenuOpen = (open) => {
    /** @type {HTMLElement} */ (mobileNav).hidden = !open;
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };
  navToggle.addEventListener('click', () => {
    setMenuOpen(/** @type {HTMLElement} */ (mobileNav).hidden);
  });
  mobileNav.addEventListener('click', (event) => {
    if (event.target instanceof HTMLAnchorElement) setMenuOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setMenuOpen(false);
  });

  const syncActiveRoute = () => {
    const activePath = (location.hash.slice(1).split('?')[0] || '/').replace(/\/$/, '') || '/';
    for (const link of document.querySelectorAll('#desktop-nav a, #mobile-nav a')) {
      const linkPath = (link.getAttribute('href') || '').replace(/^#/, '').replace(/\/$/, '') || '/';
      const active = linkPath === activePath
        || (linkPath !== '/' && activePath.startsWith(`${linkPath}/`));
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  };
  addEventListener('hashchange', syncActiveRoute);
  syncActiveRoute();
}

/** @param {ShellPage[]} pages */
export function visibleNavigationPages(pages) {
  return pages.filter((page) => page.nav !== false && !page.path.includes('/:'));
}
