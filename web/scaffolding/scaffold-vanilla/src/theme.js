// @ts-check
/**
 * Dark / light mode toggle, persisted to localStorage. Initial theme
 * is applied by an inline script in index.html to avoid flash-of-light.
 */

import { storage } from './storage.js';

export function initTheme() {
  const toggle = document.getElementById('theme-toggle');
  if (!toggle) return;

  toggle.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme;
    const explicit = current === 'dark' || current === 'light';
    const next = (explicit ? current : preferred()) === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    storage.set('theme', next);
  });
}

/** @returns {'dark' | 'light'} */
function preferred() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
