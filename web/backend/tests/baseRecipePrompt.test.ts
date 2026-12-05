/**
 * The Base builder's four cards are recipes on one scaffold. The recipe id
 * reaches the model as a `## Recipe` section right after the shared Base
 * orientation — and only there: a generic scaffold must never grow a recipe
 * section, and an unknown recipe must add nothing rather than fail the build.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// @ts-expect-error JS module imported into TS test
import { buildSystemPrompt, resetInstructionHash } from '../agent/systemPrompt.js';
// @ts-expect-error JS module imported into TS test
import { BASE_RECIPES, baseRecipePromptSection, isBaseRecipe } from '../services/baseRecipes.js';

let root: string;

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'base-recipe-prompt-'));
});

afterAll(() => {
  resetInstructionHash(root);
  fs.rmSync(root, { recursive: true, force: true });
});

const build = (opts: Record<string, unknown>) =>
  buildSystemPrompt({ projectRoot: root, backendToolsAvailable: false, ...opts }) as Promise<string>;

describe('Base recipes', () => {
  it('offers exactly the four builder cards', () => {
    expect(BASE_RECIPES.map((r: { id: string }) => r.id)).toEqual(['payments', 'social', 'game', 'mint']);
    for (const recipe of BASE_RECIPES) {
      expect(recipe.label).toMatch(/^[A-Z]/);
      expect(recipe.guidance.length).toBeGreaterThan(200);
    }
    expect(isBaseRecipe('payments')).toBe(true);
    expect(isBaseRecipe('finance')).toBe(false);
    expect(isBaseRecipe(undefined)).toBe(false);
    expect(baseRecipePromptSection('nope')).toBeNull();
  });

  it('appends the Payments guidance after the Base orientation for recipe: payments', async () => {
    const prompt = await build({ scaffoldId: 'scaffold-base', recipe: 'payments' });
    const orientationAt = prompt.indexOf('This is a **Base App**');
    const recipeAt = prompt.indexOf('## Recipe: Payments');
    expect(orientationAt).toBeGreaterThan(-1);
    expect(recipeAt).toBeGreaterThan(orientationAt);
    expect(prompt).toContain('NEXT_PUBLIC_TIP_RECIPIENT');
    expect(prompt).not.toContain('## Recipe: Mint');
  });

  it('adds no recipe section without a recipe, with an unknown one, or on another scaffold', async () => {
    const bare = await build({ scaffoldId: 'scaffold-base' });
    expect(bare).toContain('This is a **Base App**');
    expect(bare).not.toContain('## Recipe:');

    const unknown = await build({ scaffoldId: 'scaffold-base', recipe: 'finance' });
    expect(unknown).not.toContain('## Recipe:');

    const next = await build({ scaffoldId: 'scaffold-next', recipe: 'payments' });
    expect(next).not.toContain('## Recipe:');
    expect(next).not.toContain('This is a **Base App**');
  });

  it('tells the truth about dependency installation', async () => {
    const prompt = await build({ scaffoldId: 'scaffold-base', recipe: 'mint' });
    expect(prompt).not.toContain('`node_modules` is already installed');
    expect(prompt).toContain('installs dependencies from `package.json` in its build sandbox');
  });
});
