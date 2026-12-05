import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
// @ts-expect-error JS module without types
import { appRateLimitFamily, canonicalApiPath } from '../lib/edgeApiPaths.js';

const ROUTES_DIR = path.resolve(__dirname, '../routes');

// Under /api/ unstripped, but polled or asset-serving, so their stripped
// forms stay outside the API limiters as they are in production today.
const UNLIMITED_WHEN_STRIPPED = [
  '/api/gallery-preview/:id/*',
  '/api/project/:projectId/preview-token',
  '/api/project/:projectId/preview-readiness',
  '/api/preview/:projectId/snapshot',
];

function apiRoutes(): string[] {
  const routes = new Set<string>();
  for (const file of readdirSync(ROUTES_DIR).filter((name) => name.endsWith('.js'))) {
    const source = readFileSync(path.join(ROUTES_DIR, file), 'utf8');
    for (const call of source.matchAll(/router\.(?:get|post|put|patch|delete|all)\(\s*(\[[^\]]*\]|'[^']*')/g)) {
      for (const literal of call[1].matchAll(/'([^']*)'/g)) {
        if (literal[1].startsWith('/api/') && !literal[1].startsWith('/api/v1')) routes.add(literal[1]);
      }
    }
  }
  return [...routes];
}

function samplePath(route: string): string {
  return route.replace(/:[A-Za-z]+/g, 'p1').replace(/\*/g, 'a.js');
}

describe('canonicalApiPath', () => {
  it('maps the stripped form of every /api/ route the limiters covered', () => {
    const uncovered = apiRoutes()
      .filter((route) => !UNLIMITED_WHEN_STRIPPED.includes(route))
      .map(samplePath)
      .filter((sample) => canonicalApiPath(sample.slice('/api'.length)) !== sample);
    expect(uncovered).toEqual([]);
  });

  it('leaves the preview, asset and health paths alone', () => {
    for (const route of UNLIMITED_WHEN_STRIPPED) {
      expect(canonicalApiPath(samplePath(route).slice('/api'.length))).toBeNull();
    }
    expect(canonicalApiPath('/health/live')).toBeNull();
    expect(canonicalApiPath('/preview/p1/index.js')).toBeNull();
  });

  it('keeps /api paths as they are and matches whole segments only', () => {
    expect(canonicalApiPath('/api/v1/builds?x=1')).toBe('/api/v1/builds');
    expect(canonicalApiPath('/mcp')).toBe('/api/mcp');
    expect(canonicalApiPath('/mcpx')).toBeNull();
    expect(canonicalApiPath('/settingsx')).toBeNull();
  });
});

// Not mounted by server.js (the v1 router has its own gallery/models/credits).
const UNMOUNTED_ROUTE_FILES = new Set(['gallery.js', 'models.js', 'credits.js']);

// Stripped-form routes deliberately outside every app-level bucket: exempt
// (health, preview assets, Stripe, token exchange, preview polling) or
// charged by their own route-level limiter.
const OUTSIDE_APP_BUCKETS = [
  /^\/health(?:\/|$)/,
  /^\/preview\//,
  /^\/gallery-preview\//,
  /^\/_next\//,
  /^\/__nextjs/,
  /^\/billing\/webhook$/,
  /^\/oauth\/token$/,
  /^\/project\/p1\/preview-(?:token|readiness)$/,
  /^\/oauth\/(?:register|revoke|device\/code)$/,
  /^\/inference\/(?:chat|chat\/completions|v1\/messages|messages)$/,
  /^\/billing\/(?:checkout|topup|portal)$/,
  /^\/project\/p1\/generate-image$/,
  /^\/waitlist$/,
  /^\/upload$/,
  /^\/app-api\//,
];

function mountedRoutes(): Array<[string, string]> {
  const routes: Array<[string, string]> = [];
  for (const file of readdirSync(ROUTES_DIR).filter((name) => name.endsWith('.js'))) {
    if (UNMOUNTED_ROUTE_FILES.has(file)) continue;
    const source = readFileSync(path.join(ROUTES_DIR, file), 'utf8');
    for (const call of source.matchAll(/router\.(get|post|put|patch|delete|all)\(\s*(\[[^\]]*\]|'[^']*')/g)) {
      for (const literal of call[2].matchAll(/'([^']*)'/g)) {
        routes.push([call[1] === 'all' ? 'GET' : call[1].toUpperCase(), literal[1]]);
      }
    }
  }
  return routes;
}

describe('appRateLimitFamily', () => {
  it('puts every mounted non-v1 route under some limiter unless it is exempt on purpose', () => {
    const unlimited = mountedRoutes()
      .filter(([, route]) => !route.startsWith('/api/'))
      .map(([method, route]) => [method, samplePath(route)] as const)
      .filter(([method, sample]) => !canonicalApiPath(sample) && !appRateLimitFamily(sample, method))
      .filter(([, sample]) => !OUTSIDE_APP_BUCKETS.some((pattern) => pattern.test(sample)))
      .map(([method, sample]) => `${method} ${sample}`);
    expect(unlimited).toEqual([]);
  });

  it('splits reads from writes and treats both forms alike', () => {
    for (const path of ['/project/p1/files', '/api/project/p1/files', '/projects', '/sessions/s1',
      '/cli/projects', '/inference/models', '/oauth/userinfo', '/billing/packs', '/agent/status',
      '/api-docs/json', '/admin/dashboard/provider-health', '/auth/wallet/session',
      '/trpc/models.list', '/api/trpc/credits.balance']) {
      expect(appRateLimitFamily(path, 'GET')).toBe('app.read');
    }
    for (const path of ['/favorites', '/api/favorites', '/project/p1/write-file', '/sessions/s1/build-log',
      '/oauth/authorize', '/agent/build', '/email/welcome', '/trpc/sessions.save']) {
      expect(appRateLimitFamily(path, 'POST')).toBe('app.write');
    }
    expect(appRateLimitFamily('/favorites/f1', 'DELETE')).toBe('app.write');
  });

  it('leaves exempt, route-limited and already-covered paths to their own limiter', () => {
    for (const [method, path] of [
      ['POST', '/billing/webhook'], ['POST', '/api/billing/webhook'],
      ['POST', '/oauth/token'], ['POST', '/api/oauth/token'],
      ['GET', '/project/p1/preview-readiness'], ['POST', '/project/p1/preview-token'],
      ['POST', '/billing/checkout'], ['POST', '/inference/chat/completions'], ['POST', '/oauth/register'],
      ['POST', '/sessions/save'], ['GET', '/project/p1/session'], ['POST', '/project/import-github'],
      ['GET', '/projects/p1/secrets'], ['GET', '/oauth/vercel/start'],
      ['GET', '/api/v1/projects'], ['GET', '/health/live'], ['GET', '/preview/p1/a.js'],
      ['GET', '/projectsx'], ['GET', '/credentials'],
    ]) {
      expect(appRateLimitFamily(path, method)).toBeNull();
    }
  });
});
