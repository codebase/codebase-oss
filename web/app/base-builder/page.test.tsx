import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASE_APPS } from '@/lib/baseApps';

const source = readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');

/**
 * The builder's four cards are recipes on one scaffold. The page must key its
 * cards on the recipe and hand the workspace `scaffold-base` plus the recipe,
 * never a per-card scaffold id.
 */
describe('/base-builder hands off one scaffold and a recipe', () => {
  it('keys the cards and icons on the recipe', () => {
    expect(source).toContain('const APP_ICONS: Record<BaseRecipeId, () => ReactElement>');
    for (const app of BASE_APPS) expect(source).toMatch(new RegExp(`^\\s+${app.recipe}: \\w+Icon,`, 'm'));
    expect(source).toContain('key={a.recipe}');
    expect(source).toContain('onClick={() => setRecipe(a.recipe)}');
    expect(source).not.toMatch(/scaffold-base-/);
  });

  it('launches the workspace with base, scaffold, recipe and prompt', () => {
    expect(source).toContain(
      'new URLSearchParams({ base: "1", scaffold: activeApp.scaffold, recipe, prompt: p })',
    );
    expect(source).toContain('window.location.href = `/workspace?${params.toString()}`');
    expect(source).not.toMatch(/mode:\s*"easy"/);
  });
});
