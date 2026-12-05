// Tiny synchronous pub/sub store. View code subscribes; data flows in via
// updates() that may be partial. No proxies, no immer — copy-on-write.

export type Listener<T> = (state: T) => void;

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((prev: T) => Partial<T>)): void;
  subscribe(listener: Listener<T>): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const listeners = new Set<Listener<T>>();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch;
      const merged = { ...state, ...next };
      let changed = false;
      for (const k of Object.keys(merged) as Array<keyof T>) {
        if (merged[k] !== state[k]) { changed = true; break; }
      }
      if (!changed) return;
      state = merged;
      for (const l of listeners) l(state);
    },
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
  };
}
