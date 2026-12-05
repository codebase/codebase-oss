/**
 * Remote-management API contract matrix (code-api-110).
 *
 * Source-derived matrix over every /api/v1 route: each route must be
 * auth-guarded by a known middleware (or sit on the explicit public-read
 * allowlist), scopes must follow the family:read|write convention, and the
 * OpenAPI spec served at /api-docs/json must never document a phantom
 * endpoint. Spec drift is frozen: the undocumented set may only shrink —
 * adding a v1 route without documenting it fails this suite.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSpec } from '../lib/openapi.js';

const V1_DIR = path.resolve(__dirname, '..', 'routes', 'v1');
// Discovery only. The middleware chain is extracted separately below: a
// registration may span several lines, so matching just the first argument
// hid the real guard and reported an authenticated route as unguarded.
const ROUTE_RE = /router\.(get|post|put|patch|delete)\(\s*'([^']+)'/g;

interface RouteEntry {
  file: string;
  method: string;
  routePath: string;
  middleware: string;
  scopes: string[];
}

function scanRoutes(): RouteEntry[] {
  const routes: RouteEntry[] = [];
  for (const file of readdirSync(V1_DIR)) {
    if (!file.endsWith('.js')) continue;
    const src = readFileSync(path.join(V1_DIR, file), 'utf-8');
    for (const m of src.matchAll(ROUTE_RE)) {
      const [, method, routePath] = m;
      if (!routePath!.startsWith('/api/v1')) continue;
      // Everything between the path and the handler body is the middleware
      // chain; stop at the handler or at the next registration.
      const tail = src.slice(m.index! + m[0]!.length, m.index! + m[0]!.length + 600);
      const stop = tail.search(/async\s*\(\s*req|\(\s*req\s*,\s*res\s*\)\s*=>|\n\s*router\./);
      const middleware = (stop === -1 ? tail : tail.slice(0, stop)).trim();
      // Scopes appear inline at the registration site by convention:
      // requireApiKey({ scopes: ['builds:write'] })
      const after = src.slice(m.index!, m.index! + 600);
      const scopeMatch = after.match(/scopes:\s*\[([^\]]*)\]/);
      const scopes = scopeMatch
        ? [...scopeMatch[1]!.matchAll(/'([^']+)'/g)].map((s) => s[1]!)
        : [];
      routes.push({
        file,
        method: method!.toUpperCase(),
        routePath: routePath!,
        middleware: middleware!.trim(),
        scopes,
      });
    }
  }
  return routes;
}

// Middlewares that constitute an auth decision at the route boundary.
const AUTH_MIDDLEWARES = [
  'requireApiKey',
  'x402OrApiKey', // API key, or a settled x402 payment that provisions one
  'optionalApiKey', // public read with optional identity enrichment
  'requirePromptIdentity',
  'requireBillingReadOrSession',
  'requireAccountAuth', // session cookie or billing:read API key
];

// Intentionally public, read-only or liveness surfaces.
const PUBLIC_ROUTES = new Set([
  'GET /api/v1/health',
  'GET /api/v1/chat/health',
  'GET /api/v1/prompts/health',
  'GET /api/v1/credits/plans',
  // Aggregate credits per build for the /models and /pricing pages; no user data.
  'GET /api/v1/models/usage',
  'GET /api/v1/prompts/shared',
  'GET /api/v1/prompts/shared/stats',
  'GET /api/v1/prompts/shared/sample',
  'GET /api/v1/prompts/shared/tags',
  // Release probe counts for the public /proof page; release facts only.
  'GET /api/v1/proof/latest',
]);

// Implemented-but-undocumented routes, frozen 2026-06-11. The chat surface
// is feature-flagged and deliberately absent from public docs; prompts/me
// and project file mutations are pending documentation. This list may only
// SHRINK — document new endpoints in lib/openapi.js as you add them.
const KNOWN_UNDOCUMENTED = new Set([
  'DELETE /api/v1/chat/admin/rooms/:roomId/members/:userId',
  'DELETE /api/v1/chat/admin/rooms/:roomId/messages/:eventId',
  'DELETE /api/v1/chat/rooms/:roomId/messages/:eventId',
  'DELETE /api/v1/chat/rooms/:roomId/messages/:eventId/pin',
  'DELETE /api/v1/chat/rooms/:roomId/messages/:eventId/reactions/:emoji',
  'DELETE /api/v1/prompts/:clientPromptId',
  'GET /api/v1/chat/admin/rooms',
  'GET /api/v1/chat/admin/rooms/:roomId/members',
  'GET /api/v1/chat/admin/stats',
  'GET /api/v1/chat/health',
  'GET /api/v1/chat/matrix/bridge',
  'GET /api/v1/chat/rooms',
  'GET /api/v1/chat/rooms/:roomId/messages',
  'GET /api/v1/chat/users/search',
  'GET /api/v1/prompts/me/tags',
  'GET /api/v1/prompts/shared/tags',
  'PATCH /api/v1/chat/admin/rooms/:roomId/members/:userId/role',
  'PATCH /api/v1/chat/rooms/:roomId/messages/:eventId',
  'PATCH /api/v1/prompts/:clientPromptId',
  'POST /api/v1/chat/rooms',
  'POST /api/v1/chat/rooms/:roomId/bot-commands',
  'POST /api/v1/chat/rooms/:roomId/bot-commands/:messageId/share',
  'POST /api/v1/chat/rooms/:roomId/invite',
  'POST /api/v1/chat/rooms/:roomId/join',
  'POST /api/v1/chat/rooms/:roomId/leave',
  'POST /api/v1/chat/rooms/:roomId/messages',
  'POST /api/v1/chat/rooms/:roomId/messages/:eventId/reactions',
  'POST /api/v1/chat/rooms/:roomId/read',
  'POST /api/v1/chat/rooms/:roomId/send',
  'POST /api/v1/chat/rooms/:roomId/typing',
  'POST /api/v1/chat/token',
  'POST /api/v1/prompts/:clientPromptId/edit-count',
  'POST /api/v1/prompts/:clientPromptId/favorite',
  'POST /api/v1/prompts/:clientPromptId/save',
  'POST /api/v1/prompts/:clientPromptId/usage',
  'PUT /api/v1/chat/rooms/:roomId/messages/:eventId/pin',
]);

// Express params → spec templates; the trailing express wildcard on file
// routes is documented as the {filepath} parameter.
const toSpecPath = (p: string) =>
  p.replace(/:([A-Za-z0-9_]+)/g, '{$1}').replace(/\/\*$/, '/{filepath}');
const key = (r: RouteEntry) => `${r.method} ${r.routePath}`;

describe('v1 API contract matrix', () => {
  const routes = scanRoutes();

  it('scans a plausible route surface', () => {
    // Floor recalibrated after the chat stack removal took 15 routes off the
    // v1 surface (was 90).
    expect(routes.length).toBeGreaterThanOrEqual(70);
  });

  it('guards every route with a known auth middleware or the public allowlist', () => {
    const violations = routes.filter((r) => {
      if (PUBLIC_ROUTES.has(key(r))) return false;
      return !AUTH_MIDDLEWARES.some((mw) => r.middleware.includes(mw));
    });
    expect(violations.map(key)).toEqual([]);
  });

  it('uses family:read|write|admin|* scope names everywhere scopes are required', () => {
    const badScopes = routes.flatMap((r) =>
      // `inference` predates the family:action scheme and is on issued keys.
      r.scopes.filter((s) => s !== 'inference' && !/^[a-z]+:(read|write|admin|\*)$/.test(s)).map((s) => `${key(r)} → ${s}`),
    );
    expect(badScopes).toEqual([]);
  });

  it('documents no phantom endpoints — every spec path is implemented', () => {
    const implemented = new Set(routes.map((r) => toSpecPath(r.routePath)));
    const phantom = Object.keys(getSpec().paths || {})
      .filter((p) => p.startsWith('/api/v1'))
      .filter((p) => !implemented.has(p));
    expect(phantom).toEqual([]);
  });

  it('never grows the undocumented set — new endpoints must be documented', () => {
    const specPaths = new Set(Object.keys(getSpec().paths || {}));
    const undocumented = routes.filter((r) => !specPaths.has(toSpecPath(r.routePath)));
    const newDrift = undocumented.map(key).filter((k) => !KNOWN_UNDOCUMENTED.has(k));
    expect(newDrift).toEqual([]);
  });

  it('declares the documented auth schemes in the spec', () => {
    const spec = getSpec();
    expect(spec.components?.securitySchemes).toBeTruthy();
    expect(Object.keys(spec.components.securitySchemes)).toContain('ApiKeyAuth');
  });
});
