// @ts-check
/**
 * Home — an overview built from the shared primitives: page header, stat
 * tiles, a filterable table with status badges, and a store whose records
 * survive reload through storage. Replace the records, columns and copy
 * with the product's own; keep the store → render → disposer shape.
 */

import { el, mount } from '../dom.js';
import { createStore } from '../store.js';
import { storage } from '../storage.js';
import { toast } from '../toast.js';

/**
 * @typedef {'open' | 'in-progress' | 'done'} ItemStatus
 * @typedef {{ id: string, title: string, team: string, status: ItemStatus, updated: string }} Item
 * @typedef {{ items: Item[], filter: ItemStatus | 'all' }} HomeState
 */

/** @type {Record<ItemStatus, { label: string, badge: string }>} */
const STATUS = {
  open: { label: 'Open', badge: 'badge' },
  'in-progress': { label: 'In progress', badge: 'badge badge--primary' },
  done: { label: 'Done', badge: 'badge badge--success' },
};

/** @type {Item[]} */
const SEED = [
  { id: 'i1', title: 'Write the onboarding checklist', team: 'Support', status: 'open', updated: '2026-10-01' },
  { id: 'i2', title: 'Review the pricing page copy', team: 'Design', status: 'in-progress', updated: '2026-10-02' },
  { id: 'i3', title: 'Rotate the staging credentials', team: 'Platform', status: 'done', updated: '2026-09-30' },
  { id: 'i4', title: 'Collect feedback from the pilot group', team: 'Research', status: 'open', updated: '2026-10-03' },
];

/** @type {import('../router.js').PageRender} */
export default function renderHome(container) {
  const store = createStore(/** @type {HomeState} */ ({
    items: storage.get('starter.items', SEED),
    filter: 'all',
  }));

  /** @param {string} id */
  const toggleDone = (id) => {
    const item = store.state.items.find((candidate) => candidate.id === id);
    if (!item) return;
    /** @type {ItemStatus} */
    const status = item.status === 'done' ? 'open' : 'done';
    const updated = new Date().toISOString().slice(0, 10);
    store.set({
      items: store.state.items.map((candidate) => (candidate.id === id ? { ...candidate, status, updated } : candidate)),
    });
    if (status === 'done') toast(`Marked “${item.title}” done`, { variant: 'success' });
  };

  /** @param {HomeState} state */
  const render = (state) => {
    const visible = state.filter === 'all' ? state.items : state.items.filter((item) => item.status === state.filter);
    const count = (/** @type {ItemStatus} */ status) => state.items.filter((item) => item.status === status).length;

    const header = el('header', { class: 'page-header' }, [
      el('div', null, [
        el('h1', null, 'Overview'),
        el('p', { class: 'page-header__meta' }, `${state.items.length} items across ${new Set(state.items.map((i) => i.team)).size} teams`),
      ]),
      el('div', { class: 'page-header__actions' }, [
        el('select', {
          class: 'select',
          'aria-label': 'Filter by status',
          value: state.filter,
          onChange: (/** @type {Event} */ event) => {
            store.set({ filter: /** @type {HomeState['filter']} */ (/** @type {HTMLSelectElement} */ (event.target).value) });
          },
        }, [
          el('option', { value: 'all' }, 'All statuses'),
          ...Object.entries(STATUS).map(([value, { label }]) => el('option', { value }, label)),
        ]),
      ]),
    ]);

    const stats = el('div', { class: 'grid grid-3' }, [
      stat('Open', count('open')),
      stat('In progress', count('in-progress')),
      stat('Done', count('done')),
    ]);

    const table = el('div', { class: 'table-wrap' }, el('table', { class: 'table' }, [
      el('thead', null, el('tr', null, [
        el('th', { scope: 'col' }, 'Done'),
        el('th', { scope: 'col' }, 'Item'),
        el('th', { scope: 'col' }, 'Team'),
        el('th', { scope: 'col' }, 'Status'),
        el('th', { scope: 'col', class: 'is-numeric' }, 'Updated'),
      ])),
      el('tbody', null, visible.length === 0
        ? el('tr', null, el('td', { colSpan: 5, class: 'empty-state' }, 'Nothing matches this filter.'))
        : visible.map((item) => el('tr', null, [
          el('td', null, el('label', { class: 'checkbox' }, [
            el('input', { type: 'checkbox', checked: item.status === 'done', 'aria-label': `Mark ${item.title} done`, onChange: () => toggleDone(item.id) }),
          ])),
          el('td', null, item.title),
          el('td', null, item.team),
          el('td', null, el('span', { class: STATUS[item.status].badge }, STATUS[item.status].label)),
          el('td', { class: 'is-numeric' }, item.updated),
        ]))),
    ]));

    mount(container, el('div', { class: 'stack' }, [header, stats, table]));
  };

  // Subscribe last: it fires synchronously with the current state and
  // persists every change. Return the unsubscribe as the route disposer.
  return store.subscribe((state) => {
    storage.set('starter.items', state.items);
    render(state);
  });
}

/**
 * @param {string} label
 * @param {number} value
 */
function stat(label, value) {
  return el('div', { class: 'stat' }, [
    el('span', { class: 'stat__label' }, label),
    el('span', { class: 'stat__value' }, String(value)),
  ]);
}
