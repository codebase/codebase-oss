import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

/**
 * Regression guard for the ownerless-resource bypass (code-* P1).
 *
 * Several ownership checks used the truthiness form
 *   `if (resource.userId && resource.userId !== caller) deny`
 * which lets a resource with a FALSY userId (an unowned / pre-sign-in row)
 * pass for ANY authenticated caller — a cross-tenant read/write. Anon
 * resources carry a truthy `anon_*` id, so the only thing the truthiness
 * check let through was genuinely ownerless rows, which nobody can prove
 * ownership of and must therefore be denied.
 *
 * The fix is the fail-closed form `if (!resource.userId || resource.userId
 * !== caller) deny`. This test fails if any guarded site regresses to the
 * permissive truthiness form.
 */

const here = dirname(fileURLToPath(import.meta.url));
const backend = join(here, '..');

// file -> substrings that MUST be present (the fail-closed checks)
const REQUIRED: Record<string, string[]> = {
  'routes/oauth.js': ['if (!project.userId || project.userId !== req.auth?.sub)'],
  'routes/projects.js': [
    'if (!project.userId || project.userId !== req.auth?.sub)',
    'if (!row.userId || row.userId !== req.auth?.sub)',
  ],
  // Stronger than a bare `session.userId === req.userId`: that form passes when
  // BOTH sides are undefined. The explicit `!!session.userId &&` denies the
  // ownerless row outright.
  'routes/v1/builds.js': ['isAdmin || (!!session.userId && session.userId === req.userId)'],
  'services/galleryService.js': ['if (!project.userId || project.userId !== userId)'],
  'services/projectService.js': ['projects.filter((p) => p.userId === userId)'],
};

// file -> permissive patterns that MUST NOT reappear
const FORBIDDEN: Record<string, RegExp[]> = {
  'routes/oauth.js': [/project\.userId && project\.userId !== req\.auth/],
  'routes/projects.js': [
    /project\.userId && project\.userId !== req\.auth/,
    /row\.userId && row\.userId !== req\.auth/,
  ],
  'routes/v1/builds.js': [/!session\.userId \|\| session\.userId === req\.userId/],
  'services/galleryService.js': [/project\.userId && project\.userId !== userId/],
  'services/projectService.js': [/!p\.userId \|\| p\.userId === userId/],
};

describe('ownership checks fail closed on unowned resources', () => {
  for (const [file, required] of Object.entries(REQUIRED)) {
    const source = readFileSync(join(backend, file), 'utf8');
    for (const needle of required) {
      it(`${file} contains fail-closed check: ${needle.slice(0, 50)}…`, () => {
        expect(source.includes(needle), `${file} missing fail-closed check`).toBe(true);
      });
    }
    for (const bad of FORBIDDEN[file] ?? []) {
      it(`${file} does not regress to permissive form: ${bad}`, () => {
        expect(bad.test(source), `${file} reintroduced permissive ownership check`).toBe(false);
      });
    }
  }
});
