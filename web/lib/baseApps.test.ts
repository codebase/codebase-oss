import { describe, expect, it } from 'vitest';
import { BASE_APPS, BASE_SCAFFOLD, baseAppFor, isBaseRecipe, isBaseScaffold } from './baseApps';
// The backend owns the recipe prompt text; the cards here must name the same
// recipes with the same labels or the builder and the prompt drift apart.
// eslint-disable-next-line import/no-restricted-paths -- Test-only parity check; not imported by the app.
import { BASE_RECIPES } from '../backend/services/baseRecipes.js';

describe('Base app catalog', () => {
  it('offers four recipes on the one Base scaffold', () => {
    expect(BASE_APPS.map((a) => a.recipe)).toEqual(['payments', 'social', 'game', 'mint']);
    expect(new Set(BASE_APPS.map((a) => a.scaffold))).toEqual(new Set([BASE_SCAFFOLD]));
    expect(BASE_SCAFFOLD).toBe('scaffold-base');
    for (const app of BASE_APPS) {
      expect(app.examples.length).toBeGreaterThanOrEqual(3);
      expect(app.hint).not.toBe('');
    }
  });

  it('mirrors the backend recipe ids and labels', () => {
    const backend = BASE_RECIPES.map((r) => [r.id, r.label]);
    expect(BASE_APPS.map((a) => [a.recipe, a.label])).toEqual(backend);
  });

  it('recognises only the Base scaffold and only its recipes', () => {
    expect(isBaseScaffold('scaffold-base')).toBe(true);
    expect(isBaseScaffold('scaffold-base-finance')).toBe(false);
    expect(isBaseScaffold('scaffold-next')).toBe(false);
    expect(isBaseScaffold(null)).toBe(false);
    expect(isBaseRecipe('mint')).toBe(true);
    expect(isBaseRecipe('finance')).toBe(false);
    expect(baseAppFor('payments')?.label).toBe('Payments');
    expect(baseAppFor('scaffold-base-finance')).toBeUndefined();
  });
});
