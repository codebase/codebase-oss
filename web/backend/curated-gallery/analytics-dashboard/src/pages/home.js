// @ts-check
/**
 * Home page — placeholder hero + 3 feature cards. The agent should replace
 * the strings below with whatever the user actually asked for.
 */

import { el, mount } from '../dom.js';

/** @type {import('../router.js').PageRender} */
export default function renderHome(container) {
  const hero = el('section', { class: 'hero' }, [
    el('div', { class: 'hero__eyebrow' }, 'CodeBase Starter'),
    el('h1', { class: 'hero__title' }, 'Your starting point.'),
    el('p', { class: 'hero__subtitle' },
      'Edit src/pages/home.js to replace this hero. ' +
      'Add new pages under src/pages/ and wire them in src/main.js.'),
    el('div', { class: 'row', style: { justifyContent: 'center' } }, [
      el('a', { class: 'btn', href: '#/counter' }, 'Try the counter'),
      el('a', { class: 'btn btn--outline', href: '#/about' }, 'Learn more'),
    ]),
  ]);

  const features = el('div', { class: 'grid grid-3' }, [
    card('Card one', 'Replace this with your first feature.'),
    card('Card two', 'Replace this with your second feature.'),
    card('Card three', 'Replace this with your third feature.'),
  ]);

  mount(container, [hero, features]);
}

/**
 * @param {string} title
 * @param {string} body
 * @returns {HTMLDivElement}
 */
function card(title, body) {
  return el('div', { class: 'card' }, [
    el('div', { class: 'card__header' }, el('h3', { class: 'card__title' }, title)),
    el('div', { class: 'card__body' }, el('p', null, body)),
  ]);
}
