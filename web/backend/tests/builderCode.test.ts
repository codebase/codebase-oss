/**
 * The owner's Base builder code: validated before it is stored, owner-only
 * over HTTP, and read back for the Publish checklist. Injection into the
 * production build is covered in deploy.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  getProject: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({ convexQuery: mocks.convexQuery, convexMutation: mocks.convexMutation }));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: mocks.getProject } }));
vi.mock('../services/cdnPublishService.js', () => ({
  readPublishedSiteObject: vi.fn(), putPublishedSiteFile: vi.fn(), publishToCdn: vi.fn(), publishOgImageToCdn: vi.fn(), isCdnConfigured: () => true,
}));
vi.mock('../services/deployService.js', () => ({
  deployToVercel: vi.fn(), deployToNetlify: vi.fn(), pollVercel: vi.fn(), pollNetlify: vi.fn(), updateDeploymentStatus: vi.fn(),
}));
vi.mock('../services/publishGate.js', () => ({ preparePublish: vi.fn(), publishEntitlementRefusal: vi.fn() }));
vi.mock('../middleware/rateLimit.js', () => ({ rateLimit: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../middleware/requireSignInAfterFirstBuild.js', () => ({ requireSignInAfterFirstBuild: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../routes/oauth.js', () => ({
  requireAuthOrSession: (req: any, res: any, next: any) => {
    const user = req.headers['x-test-user'];
    if (!user) return res.status(401).json({ error: 'unauthenticated' });
    req.auth = { sub: user, scopes: ['projects', 'deploys:write'] };
    return next();
  },
  requireScope: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../lib/logger.js', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));
const INTERNAL = {
  internal: {
    projects: { getInternal: 'projects.getInternal', setBuilderCode: 'projects.setBuilderCode' },
    projectDomains: { listByProject: 'projectDomains.listByProject' },
  },
};
vi.mock('../../convex/_generated/api.js', () => INTERNAL);
vi.mock('/convex/_generated/api.js', () => INTERNAL);

import {
  BUILDER_CODE_RE,
  builderCodeStatus,
  clearBuilderCode,
  normalizeBuilderCode,
  setBuilderCode,
  storedBuilderCode,
  // @ts-ignore — plain JS module
} from '../services/builderCodeService.js';
import deployRouter from '../routes/deploy.js';
import { invokeJson } from './helpers/expressHarness';

const originalPlatformCode = process.env.CODEBASE_BASE_BUILDER_CODE;

beforeEach(() => {
  delete process.env.CODEBASE_BASE_BUILDER_CODE;
  mocks.convexQuery.mockReset().mockResolvedValue({ projectId: 'p1' });
  mocks.convexMutation.mockReset().mockResolvedValue({ builderCode: 'bc_abc123' });
  mocks.getProject.mockReset().mockResolvedValue({ id: 'p1', userId: 'owner', scaffoldId: 'scaffold-base' });
  return () => {
    if (originalPlatformCode === undefined) delete process.env.CODEBASE_BASE_BUILDER_CODE;
    else process.env.CODEBASE_BASE_BUILDER_CODE = originalPlatformCode;
  };
});

describe('normalizeBuilderCode', () => {
  it('accepts bc_ plus six or more letters and digits, trimmed, and nothing else', () => {
    expect(normalizeBuilderCode('  bc_a1B2c3D4 ')).toEqual({ ok: true, code: 'bc_a1B2c3D4' });
    expect(normalizeBuilderCode('bc_abc123')).toEqual({ ok: true, code: 'bc_abc123' });
    for (const bad of ['', '   ', 'bc_abc12', 'BC_abc123', 'abc123456', 'bc_abc-1234', 'bc_ab c123', `bc_${'a'.repeat(90)}`, 42, null]) {
      const verdict = normalizeBuilderCode(bad as any);
      expect(verdict.ok, String(bad)).toBe(false);
      expect((verdict as { error: string }).error).toMatch(/bc_/);
    }
    expect(BUILDER_CODE_RE.source).toBe('^bc_[A-Za-z0-9]{6,}$');
  });
});

describe('builderCodeService', () => {
  it('reports the stored code, whether a platform code exists, and that changes apply on the next publish', async () => {
    mocks.convexQuery.mockResolvedValueOnce({ projectId: 'p1', builderCode: 'bc_stored1' });
    expect(await builderCodeStatus({ projectId: 'p1' })).toEqual({
      builderCode: 'bc_stored1', platformCode: false, appliesOnNextPublish: true, getCodeUrl: 'https://base.dev',
    });
    process.env.CODEBASE_BASE_BUILDER_CODE = ' bc_platform1 ';
    expect(await builderCodeStatus({ projectId: 'p1' })).toMatchObject({ builderCode: null, platformCode: true });
  });

  it('stores only a valid code and clears through the same mutation without a value', async () => {
    const refused = await setBuilderCode({ projectId: 'p1', userId: 'owner', builderCode: 'nope' });
    expect(refused.status).toBe(400);
    expect(mocks.convexMutation).not.toHaveBeenCalled();

    const saved = await setBuilderCode({ projectId: 'p1', userId: 'owner', builderCode: ' bc_abc123 ' });
    expect(saved).toEqual({ status: 200, body: { builderCode: 'bc_abc123', platformCode: false, appliesOnNextPublish: true, getCodeUrl: 'https://base.dev' } });
    expect(mocks.convexMutation).toHaveBeenCalledWith('projects.setBuilderCode', { projectId: 'p1', userId: 'owner', builderCode: 'bc_abc123' });

    const cleared = await clearBuilderCode({ projectId: 'p1', userId: 'owner' });
    expect(cleared.body.builderCode).toBeNull();
    expect(mocks.convexMutation).toHaveBeenLastCalledWith('projects.setBuilderCode', { projectId: 'p1', userId: 'owner' });
  });

  it('reads the stored code for publishing and never throws when Convex is unavailable or the value is malformed', async () => {
    mocks.convexQuery.mockResolvedValueOnce({ builderCode: 'bc_abc123' });
    expect(await storedBuilderCode('p1')).toBe('bc_abc123');
    mocks.convexQuery.mockResolvedValueOnce({ builderCode: 'garbage' });
    expect(await storedBuilderCode('p1')).toBeNull();
    mocks.convexQuery.mockRejectedValueOnce(new Error('convex down'));
    expect(await storedBuilderCode('p1')).toBeNull();
  });
});

describe('/api/deploy/codebase/:projectId/builder-code', () => {
  const app = express();
  app.use(express.json());
  app.use(deployRouter);
  const owner = { 'x-test-user': 'owner' };

  it('is owner-only and answers 404 for anyone else', async () => {
    const stranger = await invokeJson(app, 'GET', '/api/deploy/codebase/p1/builder-code', { headers: { 'x-test-user': 'stranger' } });
    expect(stranger.status).toBe(404);
    const anonymous = await invokeJson(app, 'PUT', '/api/deploy/codebase/p1/builder-code', { body: { builderCode: 'bc_abc123' } });
    expect(anonymous.status).toBe(401);
    expect(mocks.convexMutation).not.toHaveBeenCalled();
  });

  it('reads, validates, stores and clears the code', async () => {
    const status = await invokeJson(app, 'GET', '/api/deploy/codebase/p1/builder-code', { headers: owner });
    expect(status.status).toBe(200);
    expect(status.json).toMatchObject({ builderCode: null, appliesOnNextPublish: true });

    const bad = await invokeJson(app, 'PUT', '/api/deploy/codebase/p1/builder-code', { headers: owner, body: { builderCode: 'bc_short' } });
    expect(bad.status).toBe(400);
    expect((bad.json as any).error).toMatch(/six letters or digits/);
    expect(mocks.convexMutation).not.toHaveBeenCalled();

    const saved = await invokeJson(app, 'PUT', '/api/deploy/codebase/p1/builder-code', { headers: owner, body: { builderCode: 'bc_abc123' } });
    expect(saved.status).toBe(200);
    expect(saved.json).toMatchObject({ builderCode: 'bc_abc123' });

    const cleared = await invokeJson(app, 'DELETE', '/api/deploy/codebase/p1/builder-code', { headers: owner });
    expect(cleared.status).toBe(200);
    expect(cleared.json).toMatchObject({ builderCode: null });
  });
});
