/**
 * Deploy routes — unit tests (Q-8).
 *
 * Mocks deployService so the HTTP layer can be tested without fetching
 * Vercel/Netlify or reading Convex.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import http from 'node:http';
import { createHmac } from 'node:crypto';

const creators = vi.hoisted(() => ({
  deployToVercel: vi.fn(),
  deployToNetlify: vi.fn(),
  pollVercel: vi.fn(),
  pollNetlify: vi.fn(),
  updateDeploymentStatus: vi.fn().mockResolvedValue(null),
}));
const mockConvexQuery = vi.hoisted(() => vi.fn());
const mockConvexMutation = vi.hoisted(() => vi.fn());
const codebaseCreators = vi.hoisted(() => ({
  deployToCodebase: vi.fn(),
  pollCodebase: vi.fn(),
  precheckCodebaseHosting: vi.fn(),
}));
const runChecklist = vi.hoisted(() => vi.fn());
const mockPrepareOutput = vi.hoisted(() => vi.fn());
const site = vi.hoisted(() => ({ listProjectDeploys: vi.fn(), rollbackDeploy: vi.fn(), unpublishSite: vi.fn() }));
const mockGetProject = vi.hoisted(() => vi.fn());
const mockGetBalance = vi.hoisted(() => vi.fn());
const mockBuildProject = vi.hoisted(() => vi.fn());
const mockResolveSecrets = vi.hoisted(() => vi.fn());
const mockCreatePublishWorkspace = vi.hoisted(() => vi.fn());
const mockRemovePublishWorkspace = vi.hoisted(() => vi.fn());

vi.mock('../services/deployService.js', () => creators);
vi.mock('../services/codebaseDeployProvider.js', () => codebaseCreators);
vi.mock('../services/codebaseSiteService.js', () => site);
vi.mock('../services/publishBuild.js', () => ({
  prepareCodebaseOutput: (...args: any[]) => mockPrepareOutput(...args),
  precheckCodebaseOutput: async () => null,
}));
vi.mock('../services/publishChecklist.js', () => ({ runChecklist }));
vi.mock('../services/creditService.js', () => ({
  getBalance: (...args: any[]) => mockGetBalance(...args),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...args: any[]) => mockGetProject(...args) },
}));
vi.mock('../services/buildSandbox.js', () => ({
  buildProject: (...args: any[]) => mockBuildProject(...args),
  createIsolatedPublishWorkspace: (...args: any[]) => mockCreatePublishWorkspace(...args),
  removeIsolatedPublishWorkspace: (...args: any[]) => mockRemovePublishWorkspace(...args),
  sanitizePublicBuildEnv: (value: Record<string, string>) => value,
}));
vi.mock('../services/projectSecretsService.js', () => ({
  resolveSecretsForSandbox: (...args: any[]) => mockResolveSecrets(...args),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));
vi.mock('../../convex/_generated/api.js', () => ({
  internal: {
    deploy: {
      getDeploymentByDeployId: 'deploy.getDeploymentByDeployId',
      recordDeployment: 'deploy.recordDeployment',
      updateDeploymentStatus: 'deploy.updateDeploymentStatus',
    },
    projects: { getInternal: 'projects.getInternal' },
  },
}));
// The GET route uses a computed dynamic import whose relative path resolves
// differently under Vitest's module runner (CWD-based, not caller-based).
// Mock the absolute path that Vitest actually tries to load so the import
// doesn't throw and the ownership-check try/catch doesn't return 503.
vi.mock('/convex/_generated/api.js', () => ({
  internal: {
    deploy: {
      getDeploymentByDeployId: 'deploy.getDeploymentByDeployId',
      recordDeployment: 'deploy.recordDeployment',
      updateDeploymentStatus: 'deploy.updateDeploymentStatus',
    },
    projects: { getInternal: 'projects.getInternal' },
  },
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import deployRouter from '../routes/deploy.js';
import { drainCodebasePublishes } from '../services/codebasePublishJobs.js';
// @ts-ignore — plain JS module
import { appIdForProject } from '../services/baseAppId.js';

// The base-kit namespace every Base publish compiles in: keccak256 of the project id.
const APP_ID_P1 = appIdForProject('p1');

const originalPlatformBuilderCode = process.env.CODEBASE_BASE_BUILDER_CODE;

function mkApp() {
  const app = express();
  app.use(express.json());
  app.use(deployRouter);
  return app;
}

type RawResponse = { status: number; body: any };

// Publishing needs its own scope: build-only tokens must not deploy.
const PUBLISH_SCOPES = ['projects', 'credits', 'deploys:write'];

function signedToken(userId = 'u1', scopes: string[] = PUBLISH_SCOPES) {
  const enc = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = enc({ alg: 'HS256', typ: 'JWT' });
  // Real scope vocabulary (launch T0.8): deploy requires 'projects'; the
  // former 'deploy' scope existed nowhere in the registered client set.
  const payload = enc({ sub: userId, scopes, iat: 1, exp: Math.floor(Date.now() / 1000) + 3600 });
  const signature = createHmac(
    'sha256',
    process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || 'codebase-oauth-secret-change-me',
  )
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

function send(
  app: express.Express,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
  userId = 'u1',
  scopes: string[] = PUBLISH_SCOPES,
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      const data = body ? JSON.stringify(body) : undefined;
      const req = http.request({
        host: '127.0.0.1',
        port: addr.port,
        path,
        method,
        headers: {
          Authorization: `Bearer ${signedToken(userId, scopes)}`,
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data).toString() } : {}),
        },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: any = text;
          try { parsed = JSON.parse(text); } catch { /* leave as string */ }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      });
      req.on('error', (err) => { server.close(); reject(err); });
      if (data) req.write(data);
      req.end();
    });
  });
}

beforeEach(() => {
  delete process.env.CODEBASE_BASE_BUILDER_CODE;
  Object.values(creators).forEach((fn: any) => fn.mockReset?.());
  creators.updateDeploymentStatus.mockResolvedValue(null);
  Object.values(codebaseCreators).forEach((fn: any) => fn.mockReset());
  runChecklist.mockReset();
  runChecklist.mockResolvedValue({ canPublish: true, checks: [], score: 100 });
  mockGetProject.mockReset();
  mockGetProject.mockResolvedValue({ id: 'p1', userId: 'u1', path: '/tmp/p1' });
  mockGetBalance.mockReset();
  mockGetBalance.mockResolvedValue({ planId: 'builder', billingStatus: 'active' });
  mockBuildProject.mockReset();
  mockBuildProject.mockResolvedValue({ success: true, duration: 10 });
  mockResolveSecrets.mockReset();
  mockResolveSecrets.mockResolvedValue({ NEXT_PUBLIC_BUILDER_CODE: 'creator' });
  mockCreatePublishWorkspace.mockReset();
  mockCreatePublishWorkspace.mockResolvedValue('/tmp/codebase-publish-p1');
  mockRemovePublishWorkspace.mockReset();
  mockRemovePublishWorkspace.mockResolvedValue(undefined);
  mockConvexQuery.mockReset();
  mockConvexQuery.mockResolvedValue({ userId: 'u1', provider: 'vercel' });
  mockConvexMutation.mockReset();
  mockConvexMutation.mockResolvedValue(null);
  mockPrepareOutput.mockReset();
  mockPrepareOutput.mockResolvedValue({
    workspace: '/tmp/codebase-publish-static',
    publishRoot: '/tmp/codebase-publish-static/dist',
    checklistDir: '/tmp/codebase-publish-static',
  });
});

/** The deployment row updates the background publish job wrote. */
function rowUpdates() {
  return mockConvexMutation.mock.calls.filter(([fn]) => fn === 'deploy.updateDeploymentStatus').map(([, args]) => args);
}

/** POST a Codebase publish, expect the 202 hand-off, and let the job finish. */
async function publishAndFinish(body: Record<string, unknown> = { projectId: 'p1' }) {
  const res = await send(mkApp(), 'POST', '/api/deploy/codebase', body);
  expect(res.status).toBe(202);
  expect(res.body).toMatchObject({ provider: 'codebase', status: 'building', poll: `/api/deploy/codebase/${res.body.deployId}` });
  await drainCodebasePublishes();
  return res;
}

afterEach(async () => {
  await drainCodebasePublishes();
  if (originalPlatformBuilderCode === undefined) {
    delete process.env.CODEBASE_BASE_BUILDER_CODE;
  } else {
    process.env.CODEBASE_BASE_BUILDER_CODE = originalPlatformBuilderCode;
  }
});

// ─── POST /api/deploy/:provider ────────────────────────────────────

describe('POST /api/deploy/:provider', () => {
  it('refuses a build-only token (the CLI default scope set) with 403', async () => {
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', { projectId: 'p1' }, 'u1', [
      'inference', 'projects', 'credits', 'builds:read', 'builds:write',
    ]);

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('insufficient_scope');
    expect(res.body.required).toContain('deploys:write');
    expect(creators.deployToVercel).not.toHaveBeenCalled();
  });

  it('returns 202 with provider result on success', async () => {
    creators.deployToVercel.mockResolvedValue({
      provider: 'vercel', deployId: 'dep_1', url: null, status: 'pending',
    });
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', {
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1',
    });
    expect(res.status).toBe(202);
    expect(res.body.deployId).toBe('dep_1');
    expect(creators.deployToVercel).toHaveBeenCalledWith({
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: undefined, project: expect.objectContaining({ id: 'p1' }),
    });
  });

  it('resolves projectDir from projectService when omitted', async () => {
    mockGetProject.mockResolvedValueOnce(null);
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', {
      userId: 'u1', projectId: 'unknown-project',
    });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/project not found/);
  });

  it('ignores client filesystem paths and fails closed without a stored owner', async () => {
    mockGetProject.mockResolvedValueOnce({ id: 'p1', path: '/srv/projects/p1', userId: null });
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', {
      projectId: 'p1', projectDir: '/etc',
    });

    expect(res.status).toBe(403);
    expect(creators.deployToVercel).not.toHaveBeenCalled();
  });

  it('requires an active paid plan before creating a deployment', async () => {
    mockGetBalance.mockResolvedValueOnce({ planId: 'free', billingStatus: 'active' });
    const free = await send(mkApp(), 'POST', '/api/deploy/codebase', { projectId: 'p1' });

    expect(free.status).toBe(402);
    expect(free.body.upgradeRequired).toBe(true);
    expect(codebaseCreators.deployToCodebase).not.toHaveBeenCalled();

    mockGetBalance.mockResolvedValueOnce({ planId: 'builder', billingStatus: 'past_due' });
    const pastDue = await send(mkApp(), 'POST', '/api/deploy/codebase', { projectId: 'p1' });

    expect(pastDue.status).toBe(402);
    expect(codebaseCreators.deployToCodebase).not.toHaveBeenCalled();
  });

  it('routes netlify to deployToNetlify', async () => {
    creators.deployToNetlify.mockResolvedValue({ deployId: 'n_1', status: 'pending' });
    const res = await send(mkApp(), 'POST', '/api/deploy/netlify', {
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1',
    });
    expect(res.status).toBe(202);
    expect(creators.deployToNetlify).toHaveBeenCalledOnce();
  });

  it('runs the launch checklist before first-party publish', async () => {
    codebaseCreators.deployToCodebase.mockResolvedValue({ deployId: 'cb-1', status: 'ready', url: 'https://p1.codebase.guru' });
    const res = await publishAndFinish({ projectId: 'p1', projectDir: '/tmp/p1' });

    expect(mockConvexMutation).toHaveBeenCalledWith('deploy.recordDeployment', expect.objectContaining({
      projectId: 'p1', userId: 'u1', provider: 'codebase', deployId: res.body.deployId, status: 'building',
    }));
    expect(mockPrepareOutput).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1', projectDir: '/tmp/p1' }));
    expect(runChecklist).toHaveBeenCalledWith('/tmp/codebase-publish-static', { scaffoldId: undefined });
    expect(codebaseCreators.deployToCodebase).toHaveBeenCalledWith(expect.objectContaining({
      projectDir: '/tmp/codebase-publish-static/dist',
      exactRoot: true,
      deployId: res.body.deployId,
    }));
    expect(mockRemovePublishWorkspace).toHaveBeenCalledWith('/tmp/codebase-publish-static');
  });

  it('fails a first-party publish whose fresh build fails, without publishing anything', async () => {
    mockPrepareOutput.mockResolvedValueOnce({
      refusal: { status: 400, body: { error: 'The production build failed.', code: 'BUILD_FAILED', buildError: 'TS2304' } },
    });
    const res = await publishAndFinish();

    expect(rowUpdates()).toEqual([expect.objectContaining({
      deployId: res.body.deployId, status: 'error', errorCode: 'BUILD_FAILED', error: 'The production build failed: TS2304',
    })]);
    expect(runChecklist).not.toHaveBeenCalled();
    expect(codebaseCreators.deployToCodebase).not.toHaveBeenCalled();
  });

  it('forces Base publishes to mainnet and injects only public production config', async () => {
    mockGetProject.mockResolvedValueOnce({
      id: 'p1',
      userId: 'u1',
      path: '/tmp/p1',
      scaffoldId: 'scaffold-base',
    });
    codebaseCreators.deployToCodebase.mockResolvedValue({ deployId: 'cb-1', status: 'ready' });

    await publishAndFinish();

    expect(mockResolveSecrets).toHaveBeenCalledWith({
      projectId: 'p1',
      scope: 'production',
      source: 'build_sandbox',
      publicOnly: true,
    });
    expect(mockBuildProject).toHaveBeenCalledWith('/tmp/codebase-publish-p1', expect.objectContaining({
      forceProductionBuild: true,
      buildEnv: {
        NEXT_PUBLIC_URL: 'https://p1.codebase.guru',
        NEXT_PUBLIC_APP_ID: APP_ID_P1,
        NEXT_PUBLIC_BUILDER_CODE: 'creator',
        NEXT_PUBLIC_BASE_NETWORK: 'mainnet',
      },
    }));
    expect(APP_ID_P1).toMatch(/^0x[0-9a-f]{64}$/);
    expect(runChecklist).toHaveBeenCalledWith('/tmp/codebase-publish-p1', expect.objectContaining({
      requiredBaseNetwork: 'mainnet',
      productionBuildEnv: expect.objectContaining({ NEXT_PUBLIC_BASE_NETWORK: 'mainnet' }),
    }));
  });

  it('adds the platform Builder Code without replacing the project code', async () => {
    process.env.CODEBASE_BASE_BUILDER_CODE = ' platform-code ';
    mockGetProject.mockResolvedValueOnce({
      id: 'p1',
      userId: 'u1',
      path: '/tmp/p1',
      scaffoldId: 'scaffold-base',
    });
    mockResolveSecrets.mockResolvedValueOnce({
      NEXT_PUBLIC_BUILDER_CODE: 'creator-code',
      NEXT_PUBLIC_CODEBASE_BUILDER_CODE: 'project-spoof',
    });
    codebaseCreators.deployToCodebase.mockResolvedValue({ deployId: 'cb-1', status: 'ready' });

    await publishAndFinish();

    expect(mockBuildProject).toHaveBeenCalledWith('/tmp/codebase-publish-p1', expect.objectContaining({
      buildEnv: {
        NEXT_PUBLIC_URL: 'https://p1.codebase.guru',
        NEXT_PUBLIC_APP_ID: APP_ID_P1,
        NEXT_PUBLIC_BUILDER_CODE: 'creator-code',
        NEXT_PUBLIC_CODEBASE_BUILDER_CODE: 'platform-code',
        NEXT_PUBLIC_BASE_NETWORK: 'mainnet',
      },
    }));
  });

  it('injects the builder code stored on the project over any env copy, next to the platform code', async () => {
    process.env.CODEBASE_BASE_BUILDER_CODE = 'bc_platform1';
    mockGetProject.mockResolvedValueOnce({ id: 'p1', userId: 'u1', path: '/tmp/p1', scaffoldId: 'scaffold-base' });
    mockResolveSecrets.mockResolvedValueOnce({ NEXT_PUBLIC_BUILDER_CODE: 'bc_stale00' });
    // The Convex project row carries the code the owner saved in the Publish checklist.
    mockConvexQuery.mockResolvedValueOnce({ projectId: 'p1', builderCode: 'bc_owner01' });
    codebaseCreators.deployToCodebase.mockResolvedValue({ deployId: 'cb-1', status: 'ready' });

    await publishAndFinish();

    expect(mockBuildProject).toHaveBeenCalledWith('/tmp/codebase-publish-p1', expect.objectContaining({
      buildEnv: {
        NEXT_PUBLIC_URL: 'https://p1.codebase.guru',
        NEXT_PUBLIC_APP_ID: APP_ID_P1,
        NEXT_PUBLIC_BUILDER_CODE: 'bc_owner01',
        NEXT_PUBLIC_CODEBASE_BUILDER_CODE: 'bc_platform1',
        NEXT_PUBLIC_BASE_NETWORK: 'mainnet',
      },
    }));
  });

  it('does not upload when the clean production build fails', async () => {
    mockGetProject.mockResolvedValueOnce({
      id: 'p1',
      userId: 'u1',
      path: '/tmp/p1',
      scaffoldId: 'scaffold-base',
    });
    mockBuildProject.mockResolvedValueOnce({ success: false, error: 'next build failed' });

    await publishAndFinish();

    expect(rowUpdates()).toEqual([expect.objectContaining({ status: 'error', errorCode: 'BUILD_FAILED', error: 'The production build failed: next build failed' })]);
    expect(runChecklist).not.toHaveBeenCalled();
    expect(codebaseCreators.deployToCodebase).not.toHaveBeenCalled();
    expect(mockRemovePublishWorkspace).toHaveBeenCalledWith('/tmp/codebase-publish-p1');
  });

  it('blocks first-party publish when a launch invariant fails', async () => {
    runChecklist.mockResolvedValueOnce({
      canPublish: false,
      score: 80,
      checks: [{ name: 'Wallet chain matches app', status: 'fail', detail: 'chain drift' }],
    });
    await publishAndFinish({ projectId: 'p1', projectDir: '/tmp/p1' });

    const [update] = rowUpdates();
    expect(update).toMatchObject({ status: 'error', errorCode: 'LAUNCH_CHECKS_FAILED' });
    expect(JSON.parse(update.detail).checklist.canPublish).toBe(false);
    expect(codebaseCreators.deployToCodebase).not.toHaveBeenCalled();
  });

  it('404s unknown provider', async () => {
    const res = await send(mkApp(), 'POST', '/api/deploy/bogus', {
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1',
    });
    expect(res.status).toBe(404);
  });

  it('400s missing projectId', async () => {
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', { userId: 'u1' });
    expect(res.status).toBe(400);
    const res2 = await send(mkApp(), 'POST', '/api/deploy/vercel', {});
    expect(res2.status).toBe(400);
  });

  it('409s with reconnect hint when provider is not connected', async () => {
    const err: any = new Error('vercel not connected');
    err.code = 'NOT_CONNECTED';
    creators.deployToVercel.mockRejectedValue(err);
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', {
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1',
    });
    expect(res.status).toBe(409);
    expect(res.body.reconnect).toBe(true);
  });

  it('400s with "run the build first" when no output directory exists', async () => {
    const err: any = new Error('No build output directory found — run the build first');
    err.code = 'NO_OUTPUT';
    creators.deployToVercel.mockRejectedValue(err);
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', {
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/No build output/);
  });

  it('502s when the provider API returns an unexpected failure', async () => {
    creators.deployToVercel.mockRejectedValue(new Error('Vercel deployment failed (500): oops'));
    const res = await send(mkApp(), 'POST', '/api/deploy/vercel', {
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1',
    });
    expect(res.status).toBe(502);
  });
});

// ─── GET /api/deploy/:provider/:deployId ───────────────────────────

describe('GET /api/deploy/:provider/:deployId', () => {
  it('returns the polled snapshot and persists it to Convex', async () => {
    creators.pollVercel.mockResolvedValue({
      status: 'ready', url: 'https://demo.vercel.app', error: null,
    });
    const res = await send(mkApp(), 'GET', '/api/deploy/vercel/dep_1?userId=u1');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.url).toBe('https://demo.vercel.app');
    // Let the fire-and-forget persistence call settle.
    await new Promise((r) => setTimeout(r, 0));
    expect(creators.updateDeploymentStatus).toHaveBeenCalledWith({
      deployId: 'dep_1', status: 'ready', url: 'https://demo.vercel.app',
    });
  });

  it('answers a Codebase poll from the row without writing the snapshot back', async () => {
    mockConvexQuery.mockResolvedValueOnce({ userId: 'u1', provider: 'codebase' });
    codebaseCreators.pollCodebase.mockResolvedValue({ deployId: 'cb-p1-1', provider: 'codebase', status: 'building', url: null });
    const res = await send(mkApp(), 'GET', '/api/deploy/codebase/cb-p1-1');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('building');
    await new Promise((r) => setTimeout(r, 0));
    expect(creators.updateDeploymentStatus).not.toHaveBeenCalled();
  });

  it('routes netlify to pollNetlify', async () => {
    mockConvexQuery.mockResolvedValueOnce({ userId: 'u1', provider: 'netlify' });
    creators.pollNetlify.mockResolvedValue({ status: 'building', url: null, error: null });
    const res = await send(mkApp(), 'GET', '/api/deploy/netlify/dep_n?userId=u1');
    expect(res.status).toBe(200);
    expect(creators.pollNetlify).toHaveBeenCalledOnce();
  });

  it('404s when the deployment belongs to a different user', async () => {
    mockConvexQuery.mockResolvedValueOnce({ userId: 'someone-else', provider: 'vercel' });
    const res = await send(mkApp(), 'GET', '/api/deploy/vercel/dep_1?userId=u1');
    expect(res.status).toBe(404);
  });

  it('409s with reconnect hint when provider is not connected', async () => {
    const err: any = new Error('vercel not connected');
    err.code = 'NOT_CONNECTED';
    creators.pollVercel.mockRejectedValue(err);
    const res = await send(mkApp(), 'GET', '/api/deploy/vercel/dep_1?userId=u1');
    expect(res.status).toBe(409);
  });

  it('returns 200 even when updateDeploymentStatus fails (best-effort persistence)', async () => {
    creators.pollVercel.mockResolvedValue({ status: 'building', url: null, error: null });
    creators.updateDeploymentStatus.mockRejectedValueOnce(new Error('convex down'));
    const res = await send(mkApp(), 'GET', '/api/deploy/vercel/dep_1?userId=u1');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('building');
  });
});

describe('Codebase site controls (browser)', () => {
  beforeEach(() => {
    for (const fn of Object.values(site)) fn.mockReset();
  });

  it('rolls back for the signed-in owner', async () => {
    site.rollbackDeploy.mockResolvedValueOnce({ deployId: 'cb-p1-9', status: 'ready', rolledBackFrom: 'cb-p1-1' });
    const res = await send(mkApp(), 'POST', '/api/deploy/codebase/deploys/cb-p1-1/rollback');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ deployId: 'cb-p1-9', rolledBackFrom: 'cb-p1-1' });
    expect(site.rollbackDeploy).toHaveBeenCalledWith({ userId: 'u1', deployId: 'cb-p1-1' });
  });

  it('passes a rollback refusal through with its code', async () => {
    site.rollbackDeploy.mockRejectedValueOnce(Object.assign(new Error('files removed'), { status: 409, code: 'ARTIFACT_PRUNED' }));
    const res = await send(mkApp(), 'POST', '/api/deploy/codebase/deploys/cb-p1-1/rollback');
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'ARTIFACT_PRUNED' });
  });

  it('unpublishes the hosted site for the owner', async () => {
    site.unpublishSite.mockResolvedValueOnce({ projectId: 'p1', unpublished: true });
    const res = await send(mkApp(), 'DELETE', '/api/deploy/codebase/p1/site');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ projectId: 'p1', unpublished: true });
    expect(site.unpublishSite).toHaveBeenCalledWith({ userId: 'u1', projectId: 'p1' });
  });

  it('refuses both to a token without the publish scope', async () => {
    const buildOnly = ['projects', 'credits'];
    const rollback = await send(mkApp(), 'POST', '/api/deploy/codebase/deploys/cb-p1-1/rollback', undefined, 'u1', buildOnly);
    const unpublish = await send(mkApp(), 'DELETE', '/api/deploy/codebase/p1/site', undefined, 'u1', buildOnly);
    expect(rollback.status).toBe(403);
    expect(unpublish.status).toBe(403);
    expect(site.rollbackDeploy).not.toHaveBeenCalled();
    expect(site.unpublishSite).not.toHaveBeenCalled();
  });
});
