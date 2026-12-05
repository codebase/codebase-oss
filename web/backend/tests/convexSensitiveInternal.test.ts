import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

/**
 * Regression guard for the unauthenticated cross-tenant IDOR class (code-aqwm).
 *
 * The self-hosted Convex deployment has NO auth.config.ts, and the browser
 * calls it directly via NEXT_PUBLIC_CONVEX_URL. Any function exported as a
 * PUBLIC `query`/`mutation`/`action` is therefore reachable unauthenticated by
 * anyone with the deployment URL, and several trusted a caller-supplied
 * `userId`/`externalId`/`sessionId` to scope data — a cross-tenant read/write.
 *
 * These functions are only ever called from the trusted server (the Express
 * backend's admin-auth Convex client, server-side tRPC, crons, the Stripe
 * webhook) — never directly from a browser client component. Making them
 * `internalQuery`/`internalMutation` keeps the server callers working (admin
 * auth may call internal functions) while making them unreachable from the
 * browser. This test fails if any of them is flipped back to public, which
 * would silently re-open the hole.
 *
 * Verified live: an unauthenticated ConvexHttpClient call to each of these is
 * rejected with "Could not find public function", while the admin-auth backend
 * client still resolves them.
 */

const here = dirname(fileURLToPath(import.meta.url));
const convexDir = join(here, '..', '..', 'convex');

import { MUST_BE_INTERNAL } from './fixtures/sensitiveConvexFunctions';

function declaredKind(source: string, fnName: string): string | null {
  // Matches: export const <fnName> = <kind>(
  const re = new RegExp(`export\\s+const\\s+${fnName}\\s*=\\s*(\\w+)\\s*\\(`);
  const m = source.match(re);
  return m ? m[1] : null;
}

describe('sensitive Convex functions must be internal-only', () => {
  for (const [moduleName, fns] of Object.entries(MUST_BE_INTERNAL)) {
    // Not every deployment carries every module. A module that isn't here has
    // no functions to expose, so skip it rather than failing the whole guard
    // and losing coverage of the modules that do exist.
    const modulePath = join(convexDir, `${moduleName}.ts`);
    if (!existsSync(modulePath)) continue;
    const source = readFileSync(modulePath, 'utf8');
    for (const fn of fns) {
      it(`${moduleName}.${fn} is internalQuery/internalMutation`, () => {
        const kind = declaredKind(source, fn);
        expect(kind, `${moduleName}.${fn} not found`).not.toBeNull();
        expect(
          kind === 'internalQuery' || kind === 'internalMutation',
          `${moduleName}.${fn} is declared as "${kind}" — it must be internalQuery/internalMutation so it is unreachable from the browser (see code-aqwm). Reverting it to public re-opens an unauthenticated cross-tenant IDOR.`,
        ).toBe(true);
      });
    }
  }

  it('routes websocket peer-message persistence through internal refs', () => {
    const source = readFileSync(join(here, '..', 'ws', 'presenceHandlers.js'), 'utf8');

    expect(source).toContain('refs?.internal?.peerMessages?.send');
    expect(source).not.toContain('api.peerMessages.send');
    expect(source).toContain('refs?.internal?.sessionActivity?.append');
    expect(source).not.toContain('refs?.api?.sessionActivity?.append');
    expect(source).not.toContain('api.sessionActivity.append');
  });
});

describe('trusted peer-message persistence', () => {
  it('uses the internal Convex namespace from the websocket handler', () => {
    const source = readFileSync(join(here, '..', 'ws', 'presenceHandlers.js'), 'utf8');

    expect(source).toContain('refs?.internal?.peerMessages?.send');
    expect(source).not.toContain('api.peerMessages.send');
  });
});


describe('trusted project-domain persistence', () => {
  it('uses the internal Convex namespace from backend callers', () => {
    const routeSource = readFileSync(join(here, '..', 'routes', 'domains.js'), 'utf8');
    const deploySource = readFileSync(join(here, '..', 'services', 'codebaseDeployProvider.js'), 'utf8');

    expect(routeSource).not.toMatch(/api\.projectDomains\./);
    expect(routeSource).toContain('internal.projectDomains.listByUser');
    expect(routeSource).toContain('internal.projectDomains.getByHostname');
    expect(routeSource).toContain('internal.projectDomains.remove');
    expect(deploySource).toContain('internal.projectDomains.registerAuto');
    expect(deploySource).not.toContain('api.projectDomains.registerAuto');
  });
});

describe('trusted Stripe webhook lookups', () => {
  it('uses the internal Convex namespace for Stripe customer IDs', () => {
    const source = readFileSync(join(here, '..', 'services', 'stripeService.js'), 'utf8');

    expect(source).toContain('internal.users.getByStripeCustomerId');
    expect(source).not.toContain('api.users.getByStripeCustomerId');
  });
});

describe('trusted session-log and rate-limit writes', () => {
  it('uses internal Convex refs from backend-only callers', () => {
    const sessionLogs = readFileSync(
      join(here, '..', 'agent', 'sessionLogShadowWriter.js'),
      'utf8',
    );
    const rateLimit = readFileSync(join(here, '..', 'middleware', 'rateLimit.js'), 'utf8');

    expect(sessionLogs).toContain('internal.sessionLogs.appendBuildLog');
    expect(sessionLogs).toContain('internal.sessionLogs.appendToolExecution');
    expect(sessionLogs).toContain('internal.sessionLogs.appendChatMessage');
    expect(sessionLogs).not.toMatch(/api\.sessionLogs\./);
    expect(rateLimit).toContain('internal.rateLimits.check');
    expect(rateLimit).not.toContain('api.rateLimits.check');
  });
});

describe('trusted deploy reads', () => {
  it('uses internal Convex refs from every backend deploy caller', () => {
    const service = readFileSync(join(here, '..', 'services', 'deployService.js'), 'utf8');
    const route = readFileSync(join(here, '..', 'routes', 'deploy.js'), 'utf8');
    const v1Route = readFileSync(join(here, '..', 'routes', 'v1', 'deploys.js'), 'utf8');

    expect(service).toContain('internal.deploy.getConnection');
    expect(service).toContain('internal.deploy.latestSiteId');
    expect(service).toContain('internal.deploy.getDeploymentByDeployId');
    expect(route).toContain('internal.deploy.getDeploymentByDeployId');
    expect(v1Route).toContain('mod.internal.deploy.getDeploymentByDeployId');

    const combined = `${service}\n${route}\n${v1Route}`;
    expect(combined).not.toMatch(
      /(?:api|mod\.api)\.deploy\.(?:getConnection|latestSiteId|getDeploymentByDeployId)/,
    );
  });
});
