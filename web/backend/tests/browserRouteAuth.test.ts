/**
 * Routes the browser calls with its session cookie must accept that cookie.
 *
 * Deploy and the billing portal used bare `requireAuth`
 * (Bearer / x-api-key only) while the workspace UI authenticates with the
 * NextAuth cookie — so every click returned 401 `missing_token` and Deploy
 * never worked from the product (product audit 2026-09-23, B1). This pins
 * the middleware choice so it cannot regress silently.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Router } from 'express';

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(), convexMutation: vi.fn().mockResolvedValue(null), convexAction: vi.fn(),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

function middlewareNames(router: Router, method: string, path: string): string[] {
  const layer = (router as any).stack.find((entry: any) =>
    [entry.route?.path].flat().includes(path) && entry.route.methods?.[method],
  );
  if (!layer) throw new Error(`route not found: ${method.toUpperCase()} ${path}`);
  return layer.route.stack.map((entry: any) => entry.handle.name);
}

const BROWSER_ROUTES: Array<[string, string, string]> = [
  ['../routes/deploy.js', 'post', '/api/deploy/:provider'],
  ['../routes/deploy.js', 'get', '/api/deploy/:provider/:deployId'],
  ['../routes/billing.js', 'post', '/billing/checkout'],
  ['../routes/billing.js', 'post', '/billing/portal'],
];

describe('browser-facing routes accept the session cookie', () => {
  for (const [mod, method, path] of BROWSER_ROUTES) {
    it(`${method.toUpperCase()} ${path} uses requireAuthOrSession, not Bearer-only requireAuth`, async () => {
      const { default: router } = await import(mod);
      const names = middlewareNames(router, method, path);
      expect(names).toContain('requireAuthOrSession');
      expect(names).not.toContain('requireAuth');
    });
  }
});
