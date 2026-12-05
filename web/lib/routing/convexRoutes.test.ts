import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { routeNeedsConvex } from './convexRoutes';

const SHELL_DIR = path.resolve(__dirname, '..', '..', 'app', '(app)', '(shell)');

/** Top-level route segments under the shell group, ignoring nested groups. */
function shellRoutes(): string[] {
  return fs.readdirSync(SHELL_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('(') && !e.name.startsWith('_'))
    .map((e) => `/${e.name}`)
    .sort();
}

/**
 * Derived from disk, deliberately.
 *
 * The hardcoded lists below are a fine sanity check but they cannot catch the
 * failure that actually happened: /studio was added under the shell group and
 * nobody added it here, so ConvexClientProvider mounted nothing and the page
 * threw "Could not find Convex client!" on open. It compiled, typechecked and
 * built. Reading the routes off disk is what makes the next one fail in CI.
 */
describe('every shell route mounts Convex', () => {
  it('finds the shell routes on disk', () => {
    expect(shellRoutes().length).toBeGreaterThan(5);
  });

  it('covers each shell route and its nested paths', () => {
    for (const route of shellRoutes()) {
      expect(
        routeNeedsConvex(route),
        `${route} renders AppLayout (which calls useQuery) but is missing from `
        + 'CONVEX_ROUTE_PREFIXES / CONVEX_ROUTES in convexRoutes.ts — it will throw '
        + '"Could not find Convex client!" at runtime',
      ).toBe(true);
      expect(routeNeedsConvex(`${route}/detail`), `${route}/detail`).toBe(true);
    }
  });
});

describe('routeNeedsConvex', () => {
  it.each([
    '/terms',
    '/privacy',
    '/dpa',
    '/downloads',
    '/',
  ])('keeps static public route %s out of Convex', (route) => {
    expect(routeNeedsConvex(route)).toBe(false);
  });

  it.each([
    '/pricing',
    '/gallery',
    '/gallery/example',
    '/frameworks',
    '/skills',
    '/templates',
    '/create',
    '/projects',
    '/settings/profile',
    '/workspace',
    '/workspace/example',
    '/admin',
  ])('allows data route %s to use Convex', (route) => {
    expect(routeNeedsConvex(route)).toBe(true);
  });
});
