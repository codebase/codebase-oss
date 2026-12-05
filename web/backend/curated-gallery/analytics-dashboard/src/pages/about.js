// @ts-check
/**
 * About page — placeholder. Replace with your own copy or repurpose this
 * route entirely (rename via src/main.js routes map).
 */

import { el, mount } from '../dom.js';

/** @type {import('../router.js').PageRender} */
export default function renderAbout(container) {
  mount(container, el('div', { class: 'card stack' }, [
    el('h2', null, 'About'),
    el('p', null, 'Replace src/pages/about.js with your own content.'),
    el('p', null, 'Add a new page: drop a file in src/pages/, wire it into src/main.js routes, link it in index.html nav.'),
  ]));
}
