import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

/**
 * Regression guard for the silent Convex-module load failure.
 *
 * `web/convex/_generated/api.js` is ESM, but `web/package.json` declares no
 * `"type"`. Node only guesses the module kind from syntax on 20.19+, so on any
 * older runtime the import throws "Cannot use import statement outside a
 * module". Every backend caller swallows that with `.catch(() => null)`
 * (convexClient's health probe, nativeStream's project mutations), so the
 * failure surfaces as "Convex API module not available" and silently dropped
 * project writes rather than a crash — and only on some machines.
 *
 * `web/convex/package.json` pins the directory to ESM so the module kind no
 * longer depends on the runtime's detection heuristics.
 */

const here = dirname(fileURLToPath(import.meta.url));
const convexDir = join(here, '..', '..', 'convex');

describe('convex generated module loading', () => {
  it('pins the convex directory to ESM', () => {
    const pkg = JSON.parse(readFileSync(join(convexDir, 'package.json'), 'utf-8'));
    expect(pkg.type).toBe('module');
  });

  it('imports the generated api the way backend callers do', async () => {
    const mod = await import(join(convexDir, '_generated', 'api.js'));
    expect(mod.api.plans.list).toBeTruthy();
    expect(mod.internal.projects).toBeTruthy();
  });
});
