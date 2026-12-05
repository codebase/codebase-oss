/**
 * Apply a design system preset's CSS tokens to the document root.
 *
 * Reads the selected theme's token map (light or dark) and sets each
 * as a CSS custom property on <html>. Also sets --radius and font-family.
 * Called from settings when the user picks a preset, and from layout on
 * initial load to restore the persisted choice.
 */

import { DEFAULT_THEMES, type ThemeDefinition } from '@/lib/designSystems/themeData';

const STORAGE_KEY = 'codebase-design-system';

/** Apply a theme's tokens to the document. Safe to call at any time. */
export function applyDesignSystem(themeId: string, colorScheme: 'light' | 'dark') {
  const theme = DEFAULT_THEMES.find((t) => t.id === themeId);
  if (!theme) return;

  const tokens = colorScheme === 'dark' ? theme.tokensDark : theme.tokensLight;
  const root = document.documentElement;

  // Apply all CSS custom properties
  for (const [key, value] of Object.entries(tokens)) {
    root.style.setProperty(key, value);
  }

  // Apply radius and fonts
  root.style.setProperty('--radius', theme.radius);
  root.style.setProperty('--font-sans', theme.fontSans);
  root.style.setProperty('--font-mono', theme.fontMono);

  // Persist choice
  try {
    localStorage.setItem(STORAGE_KEY, themeId);
  } catch { /* private browsing */ }
}

/** Remove all design system overrides (reset to default CSS). */
export function clearDesignSystem() {
  const root = document.documentElement;
  const allKeys = new Set<string>();
  for (const t of DEFAULT_THEMES) {
    for (const k of Object.keys(t.tokensLight)) allKeys.add(k);
    for (const k of Object.keys(t.tokensDark)) allKeys.add(k);
  }
  for (const key of allKeys) {
    root.style.removeProperty(key);
  }
  root.style.removeProperty('--radius');
  root.style.removeProperty('--font-sans');
  root.style.removeProperty('--font-mono');
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch { /* private browsing */ }
}

/** Read the persisted design system ID from localStorage. */
export function getPersistedDesignSystem(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) || 'base';
  } catch {
    return 'base';
  }
}

/** Get a theme definition by ID. */
export function getThemeById(id: string): ThemeDefinition | undefined {
  return DEFAULT_THEMES.find((t) => t.id === id);
}
