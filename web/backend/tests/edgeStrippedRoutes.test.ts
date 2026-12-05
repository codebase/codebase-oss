/**
 * The production edge forwards codebase.design/api/v1/* unchanged but strips
 * /api from every other /api/* request. Every non-v1 route registered under a
 * literal /api/ prefix must therefore also answer without it.
 */
import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

vi.mock('../routes/oauth.js', () => ({
  requireAuthOrSession: (_req: any, res: any) => res.status(401).json({ error: 'auth required' }),
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  getSessionExternalId: async () => null,
  verifyJWT: () => null,
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
  deriveIdentity: () => ({ key: 'ip:test', tier: 'anon' }),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import accountSettingsRoutes from '../routes/accountSettings.js';
import credentialRoutes from '../routes/credentials.js';
import domainRoutes from '../routes/domains.js';
import enhancePromptRoutes from '../routes/enhancePrompt.js';
import workspaceRoutes from '../routes/workspace.js';
import deployRoutes from '../routes/deploy.js';
import { invokeJson } from './helpers/expressHarness.js';

const ROUTES_DIR = path.resolve(__dirname, '../routes');

// The stripped form of /api/preview/:id/snapshot is /preview/:id/snapshot,
// which the preview proxy already serves from the user's own app.
const NOT_STRIPPABLE = new Set(['/api/preview/:projectId/snapshot']);

function registeredPaths(source: string): string[][] {
  const calls = source.matchAll(/router\.(?:get|post|put|patch|delete|all)\(\s*(\[[^\]]*\]|'[^']*')/g);
  return [...calls].map((match) => [...match[1].matchAll(/'([^']*)'/g)].map((literal) => literal[1]));
}

describe('edge-stripped route registration', () => {
  it('registers every non-v1 /api/ route without the prefix too', () => {
    const missing: string[] = [];
    for (const file of readdirSync(ROUTES_DIR).filter((name) => name.endsWith('.js'))) {
      const source = readFileSync(path.join(ROUTES_DIR, file), 'utf8');
      for (const paths of registeredPaths(source)) {
        for (const route of paths) {
          if (!route.startsWith('/api/') || route.startsWith('/api/v1') || NOT_STRIPPABLE.has(route)) continue;
          if (!paths.includes(route.slice('/api'.length))) missing.push(`${file}: ${route}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  const app = express();
  app.use(express.json());
  app.use(accountSettingsRoutes);
  app.use(credentialRoutes);
  app.use(domainRoutes);
  app.use(enhancePromptRoutes);
  app.use(workspaceRoutes);
  app.use(deployRoutes);

  // Reaching auth (401) rather than Express's 404 proves the route matched.
  for (const [method, url] of [
    ['POST', '/settings/profile'],
    ['POST', '/settings/preferences'],
    ['GET', '/settings/export'],
    ['GET', '/settings/usage-queue'],
    ['GET', '/credentials'],
    ['GET', '/domains'],
    ['POST', '/domains/slug'],
    ['POST', '/enhance-prompt'],
    ['POST', '/workspace/proj1/share'],
    ['POST', '/deploy/vercel'],
    ['GET', '/deploy/vercel/dep-1'],
  ]) {
    it(`routes the stripped ${method} ${url}`, async () => {
      const res = await invokeJson(app as any, method, url, { body: method === 'GET' ? undefined : {} });
      expect(res.status).toBe(401);
    });
  }
});
