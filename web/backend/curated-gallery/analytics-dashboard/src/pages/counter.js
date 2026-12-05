// @ts-check
/**
 * Counter page — demonstrates the store + toast pattern. Shows the
 * agent how to wire reactive state without a framework.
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
    const card = el('div', { class: 'card', style: { maxWidth: '420px', margin: '0 auto' } }, [
      el('div', { class: 'card__header' }, [
        el('h2', { class: 'card__title' }, 'Counter'),
      ]),
      el('div', { class: 'card__body stack' }, [
        el('p', null, 'A persisted counter — demonstrates createStore + storage.'),
        el('div', { class: 'row', style: { justifyContent: 'center', padding: 'var(--space-6) 0' } }, [
          el('div', { style: { fontSize: '4rem', fontWeight: '700', lineHeight: '1' } }, String(state.count)),
        ]),
        el('div', { class: 'row', style: { justifyContent: 'center' } }, [
          el('button', {
            class: 'btn btn--outline',
            onClick: () => store.set({ count: state.count - 1 }),
          }, '−'),
          el('button', {
            class: 'btn',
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

  // Subscribe — fires immediately with current state.
  const unsubscribe = store.subscribe((state) => {
    storage.set('counter.count', state.count);
    render(state);
  });

  // Return a disposer so the router cleans up on navigation.
  return unsubscribe;
}
