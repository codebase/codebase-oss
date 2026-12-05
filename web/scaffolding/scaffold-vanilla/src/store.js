// @ts-check
/**
 * Reactive store — the smallest useful pattern for shared state.
 *
 *   const counter = createStore({ count: 0 });
 *   counter.subscribe((state) => console.log(state.count));
 *   counter.set({ count: counter.state.count + 1 });
 *
 * Subscribers are notified synchronously when set() produces a changed
 * state object (shallow reference check). For batched updates, call
 * set() once with a derived object instead of multiple times.
 */

/**
 * @template State
 * @typedef {object} Store
 * @property {() => State} getState
 * @property {(patch: Partial<State> | ((prev: State) => Partial<State>)) => void} set
 * @property {(listener: (state: State) => void) => () => void} subscribe
 */

/**
 * @template State
 * @param {State} initial
 * @returns {Store<State> & { readonly state: State }}
 */
export function createStore(initial) {
  /** @type {State} */
  let state = { ...initial };
  /** @type {Set<(state: State) => void>} */
  const subscribers = new Set();

  return {
    get state() { return state; },
    getState() { return state; },

    set(patch) {
      const resolved = typeof patch === 'function'
        ? /** @type {(prev: State) => Partial<State>} */ (patch)(state)
        : patch;
      if (resolved === state) return; // preserve the functional no-op contract
      const next = { ...state, ...resolved };
      state = /** @type {State} */ (next);
      for (const sub of subscribers) {
        try { sub(state); } catch (err) { console.error('Store subscriber failed', err); }
      }
    },

    subscribe(fn) {
      subscribers.add(fn);
      // Fire once with current state so subscribers don't need an extra init.
      try { fn(state); } catch (err) { console.error('Store subscriber failed', err); }
      return () => subscribers.delete(fn);
    },
  };
}
