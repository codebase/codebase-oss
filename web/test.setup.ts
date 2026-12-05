// test.setup.ts — Frontend test environment setup
// Note: @testing-library/jest-dom matchers will be imported per-file
// when jsdom environment is used for component tests.

// Mock localStorage for tests that reference it
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
    get length() { return Object.keys(store).length; },
    key: (i: number) => Object.keys(store)[i] || null,
  };
})();
// configurable + writable so individual test files can substitute their
// own localStorage mock. Without this, redefining throws "Cannot redefine
// property: localStorage" in CI's pooled workers.
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  configurable: true,
  writable: true,
});

// jsdom does not implement window.matchMedia; Mantine v7 calls it on mount.
// Provide a no-op stub so component tests render under MantineProvider.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

// jsdom does not ship a canvas implementation. Components that render
// decorative canvas effects should still be mountable in unit tests.
if (typeof HTMLCanvasElement !== 'undefined') {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => null,
  });
}

// Mock crypto.randomUUID for project name generation
if (!globalThis.crypto) {
  Object.defineProperty(globalThis, 'crypto', {
    value: { randomUUID: () => '12345678-1234-1234-1234-123456789abc' },
  });
} else if (!globalThis.crypto.randomUUID) {
  Object.defineProperty(globalThis.crypto, 'randomUUID', {
    value: () => '12345678-1234-1234-1234-123456789abc',
  });
}
