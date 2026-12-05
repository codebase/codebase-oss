import { describe, it, expect, beforeEach } from 'vitest';

// Mock localStorage — defineProperty rather than vi.stubGlobal so a prior
// test that put localStorage on globalThis as non-configurable doesn't
// crash us with "Cannot redefine property: localStorage" in CI.
const store: Record<string, string> = {};
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  writable: true,
  value: {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
  },
});

// Mock document.documentElement.style — same defineProperty reason.
const styleMap: Record<string, string> = {};
Object.defineProperty(globalThis, 'document', {
  configurable: true,
  writable: true,
  value: {
    documentElement: {
      style: {
        setProperty: (k: string, v: string) => { styleMap[k] = v; },
        removeProperty: (k: string) => { delete styleMap[k]; },
      },
    },
  },
});

describe('applyDesignSystem', () => {
  beforeEach(() => {
    Object.keys(store).forEach((k) => delete store[k]);
    Object.keys(styleMap).forEach((k) => delete styleMap[k]);
  });

  it('applies CSS custom properties from the base theme', async () => {
    const { applyDesignSystem } = await import('../applyDesignSystem');
    applyDesignSystem('base', 'dark');
    expect(styleMap['--background']).toBe('240 10% 3.9%');
    expect(styleMap['--primary']).toBe('217 91% 60%');
    expect(styleMap['--radius']).toBe('0.5rem');
  });

  it('applies light tokens when colorScheme is light', async () => {
    const { applyDesignSystem } = await import('../applyDesignSystem');
    applyDesignSystem('base', 'light');
    expect(styleMap['--background']).toBe('0 0% 100%');
    expect(styleMap['--primary']).toBe('221 83% 53%');
  });

  it('persists the choice to localStorage', async () => {
    const { applyDesignSystem } = await import('../applyDesignSystem');
    applyDesignSystem('cosmic-night', 'dark');
    expect(store['codebase-design-system']).toBe('cosmic-night');
  });

  it('getPersistedDesignSystem returns base by default', async () => {
    const { getPersistedDesignSystem } = await import('../applyDesignSystem');
    expect(getPersistedDesignSystem()).toBe('base');
  });

  it('getPersistedDesignSystem returns persisted value', async () => {
    store['codebase-design-system'] = 'mono';
    const { getPersistedDesignSystem } = await import('../applyDesignSystem');
    expect(getPersistedDesignSystem()).toBe('mono');
  });

  it('clearDesignSystem removes all token properties', async () => {
    const { applyDesignSystem, clearDesignSystem } = await import('../applyDesignSystem');
    applyDesignSystem('base', 'dark');
    expect(Object.keys(styleMap).length).toBeGreaterThan(0);
    clearDesignSystem();
    expect(styleMap['--background']).toBeUndefined();
    expect(styleMap['--radius']).toBeUndefined();
    expect(store['codebase-design-system']).toBeUndefined();
  });

  it('does nothing for unknown theme ID', async () => {
    const { applyDesignSystem } = await import('../applyDesignSystem');
    applyDesignSystem('nonexistent-theme', 'dark');
    expect(Object.keys(styleMap).length).toBe(0);
  });

  it('getThemeById returns the correct theme', async () => {
    const { getThemeById } = await import('../applyDesignSystem');
    const theme = getThemeById('mono');
    expect(theme?.name).toBe('Mono');
    expect(theme?.category).toBe('neutral');
  });
});
