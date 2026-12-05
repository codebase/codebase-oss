// @ts-check
/**
 * Counter — the smallest store + storage + toast example. Shows the
 * subscribe-last pattern: build the handlers, subscribe, return the
 * unsubscribe as the route disposer.
 */

import { el, mount } from '../dom.js';
import { createStore } from '../store.js';
import { toast } from '../toast.js';
import { storage } from '../storage.js';

/**
 * @typedef {object} CounterState
 * @property {number} count
 */

/** @type {import('../router.js').PageRender} */
export default function renderCounter(container) {
  /** @type {CounterState} */
  const initial = { count: storage.get('counter.count', 0) };
  const store = createStore(initial);

  /** @param {CounterState} state */
  const render = (state) => {
    const card = el('div', { class: 'card counter' }, [
      el('div', { class: 'card__header' }, [
        el('h1', { class: 'card__title' }, 'Counter'),
      ]),
      el('div', { class: 'card__body stack' }, [
        el('p', { class: 'counter__value', 'aria-live': 'polite' }, String(state.count)),
        el('div', { class: 'row counter__actions' }, [
          el('button', {
            class: 'btn btn--outline',
            'aria-label': 'Decrease',
            onClick: () => store.set({ count: state.count - 1 }),
          }, '−'),
          el('button', {
            class: 'btn',
            'aria-label': 'Increase',
            onClick: () => store.set({ count: state.count + 1 }),
          }, '+'),
          el('button', {
            class: 'btn btn--ghost',
            onClick: () => {
              store.set({ count: 0 });
              toast('Counter reset', { variant: 'success' });
            },
          }, 'Reset'),
        ]),
      ]),
    ]);
    mount(container, card);
  };

  // Subscribe last — it fires immediately with the current state.
  const unsubscribe = store.subscribe((state) => {
    storage.set('counter.count', state.count);
    render(state);
  });

  // Return a disposer so the router cleans up on navigation.
  return unsubscribe;
}
