import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mockStartCodebasePublish = vi.fn();
const mockPollCodebase = vi.fn();
const limited = vi.hoisted(() => ({ families: new Set<string>() }));
const mockGetProject = vi.fn();
const mockDeployToDigitalOcean = vi.fn();
const mockPollDigitalOcean = vi.fn();
const mockDeployToGithubPages = vi.fn();
const mockPollGithubPages = vi.fn();
const mockConvexQuery = vi.fn();
const mockGetBalance = vi.fn();
const mockRunChecklist = vi.fn();
const site = vi.hoisted(() => ({ listProjectDeploys: vi.fn(), rollbackDeploy: vi.fn(), unpublishSite: vi.fn() }));

vi.mock('../services/codebaseSiteService.js', () => site);
vi.mock('../services/publishBuild.js', () => ({
  prepareCodebaseOutput: async () => ({ workspace: '/tmp/stage', publishRoot: '/tmp/stage', checklistDir: '/tmp/stage' }),
}));

vi.mock('../services/creditService.js', () => ({
  getBalance: (...args: any[]) => mockGetBalance(...args),
}));

vi.mock('../services/publishChecklist.js', () => ({
  runChecklist: (...args: any[]) => mockRunChecklist(...args),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const requiredScopes = opts.scopes || [];
    if (req.headers['x-api-key'] !== 'good-key') {
      return res.status(401).json({ error: 'API key required' });
    }
    const scopes = ['deploys:read', 'deploys:write'];
    for (const scope of requiredScopes) {
      if (!scopes.includes(scope)) return res.status(403).json({ error: `Missing required scope: ${scope}` });
    }
    req.userId = 'api-user';
    req.apiKey = { scopes };
    next();
  },
}));

vi.mock('../services/deployService.js', () => ({
  deployToVercel: vi.fn(),
  deployToNetlify: vi.fn(),
  pollVercel: vi.fn(),
  pollNetlify: vi.fn(),
  deployToDigitalOcean: (...args: any[]) => mockDeployToDigitalOcean(...args),
  pollDigitalOcean: (...args: any[]) => mockPollDigitalOcean(...args),
  deployToGithubPages: (...args: any[]) => mockDeployToGithubPages(...args),
  pollGithubPages: (...args: any[]) => mockPollGithubPages(...args),
}));

vi.mock('../services/codebaseDeployProvider.js', () => ({
  pollCodebase: (...args: any[]) => mockPollCodebase(...args),
}));
vi.mock('../services/codebasePublishJobs.js', () => ({
  startCodebasePublish: (...args: any[]) => mockStartCodebasePublish(...args),
}));

vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...args: any[]) => mockGetProject(...args) },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  // A limiter answers 429 while its family is listed in `limited`.
  rateLimit: (opts: { family: string }) => (_req: any, res: any, next: any) => (
    limited.families.has(opts.family) ? res.status(429).json({ error: 'rate limited', family: opts.family }) : next()
  ),
  deriveBuildCreationIdentity: () => ({ key: 'u:test', tier: 'free' }),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  internal: {
    deploy: {
      getDeploymentByDeployId: 'deploy.getDeploymentByDeployId',
    },
  },
}));

import deployRoutes from '../routes/v1/deploys.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
import { invokeJson } from './helpers/expressHarness.js';

let app: express.Express;

beforeAll(async () => {
  // The route's getDeploymentForPoll uses a computed dynamic import:
  //   import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'))
  // Vite's module runner resolves this server-relative to '/convex/_generated/api.js',
  // which is outside the backend Vite root and cannot be served normally.
  // Preset the lazy module cache so the dynamic import finds the mock exports
  // without needing Vite to fetch the out-of-root file.
  const mocker = (globalThis as any).__vitest_mocker__;
  const evalMods = mocker?.moduleRunner?.evaluatedModules;
  if (evalMods && typeof evalMods.ensureModule === 'function') {
    const serverId = '/convex/_generated/api.js';
    const node = evalMods.ensureModule(serverId, serverId);
    node.exports = { internal: { deploy: { getDeploymentByDeployId: 'deploy.getDeploymentByDeployId' } } };
    node.evaluated = true;
    node.meta = { id: serverId, url: serverId, file: null, code: '', invalidate: false };
    node.promise = Promise.resolve(node.exports);
  }

  app = express();
  app.use(deployRoutes);
});

beforeEach(() => {
  limited.families.clear();
  mockStartCodebasePublish.mockReset();
  mockPollCodebase.mockReset();
  mockDeployToDigitalOcean.mockReset();
  mockPollDigitalOcean.mockReset();
  mockDeployToGithubPages.mockReset();
  mockPollGithubPages.mockReset();
  mockConvexQuery.mockReset();
  mockGetBalance.mockReset().mockResolvedValue({ planId: 'pro', billingStatus: 'active' });
  mockRunChecklist.mockReset().mockResolvedValue({ canPublish: true, checks: [] });
  mockGetProject.mockReset();
  mockGetProject.mockResolvedValue({
    id: 'proj-1',
    userId: 'api-user',
    path: '/tmp/proj-1',
  });
  mockConvexQuery.mockResolvedValue({
    userId: 'api-user',
    projectId: 'proj-1',
    provider: 'codebase',
  });
});

describe('v1 deploys publish gates', () => {
  it('refuses a free-plan key owner before publishing anything', async () => {
    mockGetBalance.mockResolvedValue({ planId: 'free' });
    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'codebase' },
    });
    expect(res.status).toBe(402);
    expect(res.json).toMatchObject({ upgradeRequired: true });
    expect(mockStartCodebasePublish).not.toHaveBeenCalled();
  });

  it('refuses a lapsed paid plan', async () => {
    mockGetBalance.mockResolvedValue({ planId: 'pro', billingStatus: 'past_due' });
    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'vercel' },
    });
    expect(res.status).toBe(402);
  });

  it('applies the deploys.create limit to a Codebase publish and not to its polls', async () => {
    limited.families.add('deploys.create');
    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'codebase' },
    });
    expect(res.status).toBe(429);
    expect(res.json).toMatchObject({ family: 'deploys.create' });
    expect(mockStartCodebasePublish).not.toHaveBeenCalled();

    mockPollCodebase.mockResolvedValue({ deployId: 'cb-proj-1-1', status: 'building' });
    const poll = await invokeJson(app, 'GET', '/api/v1/deploys/codebase/cb-proj-1-1', { headers: { 'x-api-key': 'good-key' } });
    expect(poll.status).toBe(200);
  });
});

describe('v1 deploys Codebase provider', () => {
  it('accepts a Codebase publish with 202 and the path to poll', async () => {
    const accepted = { deployId: 'cb-proj-1-1', provider: 'codebase', status: 'building', poll: '/api/v1/deploys/codebase/cb-proj-1-1' };
    mockStartCodebasePublish.mockResolvedValue({ status: 202, body: accepted });

    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'codebase', name: 'Launch build' },
    });

    expect(res.status).toBe(202);
    expect(res.json).toEqual(accepted);
    expect(mockStartCodebasePublish).toHaveBeenCalledWith({
      userId: 'api-user',
      projectId: 'proj-1',
      project: expect.objectContaining({ id: 'proj-1' }),
      projectDir: '/tmp/proj-1',
      name: 'Launch build',
      pollBase: '/api/v1/deploys/codebase',
    });
    // The build runs in the job, not in the request.
    expect(mockRunChecklist).not.toHaveBeenCalled();
  });

  it('passes a refusal that needs no build straight through', async () => {
    mockStartCodebasePublish.mockResolvedValue({ status: 422, body: { code: 'NEXT_SERVER_FEATURES', error: 'needs a server', files: [{ file: 'app/api/x/route.ts' }] } });
    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'codebase' },
    });
    expect(res.status).toBe(422);
    expect(res.json).toMatchObject({ code: 'NEXT_SERVER_FEATURES', files: [{ file: 'app/api/x/route.ts' }] });
  });

  it('polls a failed Codebase publish with its code and message', async () => {
    mockPollCodebase.mockResolvedValue({
      deployId: 'cb-proj-1-1', provider: 'codebase', status: 'error', code: 'BUILD_FAILED', message: 'The production build failed: x', error: 'The production build failed: x',
    });
    const res = await invokeJson(app, 'GET', '/api/v1/deploys/codebase/cb-proj-1-1', { headers: { 'x-api-key': 'good-key' } });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ status: 'error', code: 'BUILD_FAILED', message: 'The production build failed: x' });
  });

  it('polls first-party Codebase deploy status', async () => {
    mockPollCodebase.mockResolvedValue({
      deployId: 'cb-proj-1-1',
      provider: 'codebase',
      status: 'ready',
      url: null,
    });

    const res = await invokeJson(app, 'GET', '/api/v1/deploys/codebase/cb-proj-1-1', {
      headers: { 'x-api-key': 'good-key' },
    });

    expect(res.status).toBe(200);
    expect(mockPollCodebase).toHaveBeenCalledWith({
      userId: 'api-user',
      deployId: 'cb-proj-1-1',
    });
    expect(res.json).toMatchObject({
      deployId: 'cb-proj-1-1',
      status: 'ready',
    });
  });

  it('deploys to DigitalOcean with an explicit App Platform target', async () => {
    mockDeployToDigitalOcean.mockResolvedValue({
      deployId: 'app-1:dep-1',
      provider: 'digitalocean',
      status: 'building',
      url: null,
    });

    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: {
        projectId: 'proj-1',
        provider: 'digitalocean',
        target: { appId: 'app-1' },
      },
    });

    expect(res.status).toBe(200);
    expect(mockDeployToDigitalOcean).toHaveBeenCalledWith({
      userId: 'api-user',
      projectId: 'proj-1',
      projectDir: '/tmp/proj-1',
      name: undefined,
      target: { appId: 'app-1' },
      project: expect.objectContaining({ id: 'proj-1' }),
    });
    expect(res.json).toMatchObject({ provider: 'digitalocean', deployId: 'app-1:dep-1' });
  });

  it('deploys to GitHub Pages with an explicit repository target', async () => {
    mockDeployToGithubPages.mockResolvedValue({
      deployId: 'commit-sha',
      provider: 'github-pages',
      status: 'building',
      url: 'https://owner.github.io/repo/',
    });

    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: {
        projectId: 'proj-1',
        provider: 'github-pages',
        target: { repository: 'owner/repo', branch: 'gh-pages' },
      },
    });

    expect(res.status).toBe(200);
    expect(mockDeployToGithubPages).toHaveBeenCalledWith({
      userId: 'api-user',
      projectId: 'proj-1',
      projectDir: '/tmp/proj-1',
      name: undefined,
      target: { repository: 'owner/repo', branch: 'gh-pages' },
      project: expect.objectContaining({ id: 'proj-1' }),
    });
    expect(res.json).toMatchObject({ provider: 'github-pages', deployId: 'commit-sha' });
  });

  it('rejects deploys for projects owned by another user', async () => {
    mockGetProject.mockResolvedValueOnce({
      id: 'proj-1',
      userId: 'someone-else',
      path: '/tmp/proj-1',
    });

    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'codebase' },
    });

    expect(res.status).toBe(404);
    expect(mockStartCodebasePublish).not.toHaveBeenCalled();
  });

  it('returns reconnect guidance when the provider connection is missing', async () => {
    const err = new Error('github-pages not connected') as Error & { code?: string };
    err.code = 'NOT_CONNECTED';
    mockDeployToGithubPages.mockRejectedValueOnce(err);

    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: {
        projectId: 'proj-1',
        provider: 'github-pages',
        target: { repository: 'owner/repo' },
      },
    });

    expect(res.status).toBe(409);
    expect(res.json).toMatchObject({ reconnect: true });
  });

  it('requires deployment ownership before polling provider status', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      userId: 'someone-else',
      projectId: 'proj-1',
      provider: 'github-pages',
    });

    const res = await invokeJson(app, 'GET', '/api/v1/deploys/github-pages/commit-sha', {
      headers: { 'x-api-key': 'good-key' },
    });

    expect(res.status).toBe(404);
    expect(mockPollGithubPages).not.toHaveBeenCalled();
  });

  it('documents codebase as a v1 deploy provider', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    expect(spec.paths['/api/v1/deploys']?.post?.responses?.['202']?.content?.['application/json']?.schema?.properties)
      .toHaveProperty('poll');
    const createProvider = spec.paths['/api/v1/deploys']?.post
      ?.requestBody?.content?.['application/json']?.schema?.properties?.provider;
    const pollProvider = spec.paths['/api/v1/deploys/{provider}/{deployId}']?.get
      ?.parameters?.find((param: { name: string }) => param.name === 'provider')?.schema;

    expect(createProvider.enum).toContain('codebase');
    expect(pollProvider.enum).toContain('codebase');
    expect(createProvider.enum).toContain('digitalocean');
    expect(pollProvider.enum).toContain('digitalocean');
    expect(createProvider.enum).toContain('github-pages');
    expect(pollProvider.enum).toContain('github-pages');
  });
});

describe('v1 deploys error mapping', () => {
  const fail = (props: Record<string, unknown>) => Object.assign(new Error(String(props.message || 'failed')), props);

  it.each([
    [{ code: 'NO_PUBLISHABLE_OUTPUT', message: 'No publishable static build found.' }, 400],
    [{ code: 'NOT_CONFIGURED', message: 'Codebase hosting is not configured.' }, 503],
    [{ code: 'SITE_SUSPENDED', status: 409, message: 'This site has been taken down.' }, 409],
    [{ code: 'cdn_secret_findings', message: 'CDN publish blocked: 1 secret.', findings: [{ file: 'app.js' }] }, 422],
    [{ code: 'DEPLOY_RECORD_UNAVAILABLE', status: 503, message: 'The publish could not be recorded.' }, 503],
  ])('passes %o through as %i with its code', async (props, status) => {
    mockStartCodebasePublish.mockRejectedValueOnce(fail(props));
    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'codebase' },
    });
    expect(res.status).toBe(status);
    expect(res.json).toMatchObject({ error: props.message, code: props.code });
    if (props.findings) expect((res.json as any).findings).toEqual(props.findings);
  });

  it('keeps an unexpected provider failure a 502', async () => {
    mockStartCodebasePublish.mockRejectedValueOnce(new Error('socket hang up'));
    const res = await invokeJson(app, 'POST', '/api/v1/deploys', {
      headers: { 'x-api-key': 'good-key' },
      body: { projectId: 'proj-1', provider: 'codebase' },
    });
    expect(res.status).toBe(502);
  });
});

describe('v1 Codebase site controls', () => {
  beforeEach(() => {
    for (const fn of Object.values(site)) fn.mockReset();
  });

  it('lists a project\'s deploys for the key owner', async () => {
    site.listProjectDeploys.mockResolvedValueOnce([{ deployId: 'cb-proj-1-1', live: true }]);
    const res = await invokeJson(app, 'GET', '/api/v1/projects/proj-1/deploys?limit=5', { headers: { 'x-api-key': 'good-key' } });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ deploys: [{ deployId: 'cb-proj-1-1', live: true }] });
    expect(site.listProjectDeploys).toHaveBeenCalledWith({ userId: 'api-user', projectId: 'proj-1', limit: 5, isAdmin: false });
  });

  it('rolls back a deploy and returns the new deploy id', async () => {
    site.rollbackDeploy.mockResolvedValueOnce({ deployId: 'cb-proj-1-9', status: 'ready', rolledBackFrom: 'cb-proj-1-1' });
    const res = await invokeJson(app, 'POST', '/api/v1/deploys/cb-proj-1-1/rollback', { headers: { 'x-api-key': 'good-key' } });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ deployId: 'cb-proj-1-9', rolledBackFrom: 'cb-proj-1-1' });
    expect(site.rollbackDeploy).toHaveBeenCalledWith({ userId: 'api-user', deployId: 'cb-proj-1-1', isAdmin: false });
  });

  it.each([[404, 'DEPLOY_NOT_FOUND'], [409, 'ARTIFACT_PRUNED'], [400, 'ROLLBACK_UNSUPPORTED']])('passes a %i %s rollback refusal through', async (status, code) => {
    site.rollbackDeploy.mockRejectedValueOnce(Object.assign(new Error('refused'), { status, code }));
    const res = await invokeJson(app, 'POST', '/api/v1/deploys/cb-proj-1-1/rollback', { headers: { 'x-api-key': 'good-key' } });
    expect(res.status).toBe(status);
    expect(res.json).toMatchObject({ code });
  });

  it('unpublishes the hosted site', async () => {
    site.unpublishSite.mockResolvedValueOnce({ projectId: 'proj-1', unpublished: true });
    const res = await invokeJson(app, 'DELETE', '/api/v1/projects/proj-1/site', { headers: { 'x-api-key': 'good-key' } });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ projectId: 'proj-1', unpublished: true });
    expect(site.unpublishSite).toHaveBeenCalledWith({ userId: 'api-user', projectId: 'proj-1', isAdmin: false });
  });

  it('requires an API key for every site control', async () => {
    for (const [method, path] of [['GET', '/api/v1/projects/proj-1/deploys'], ['POST', '/api/v1/deploys/x/rollback'], ['DELETE', '/api/v1/projects/proj-1/site']]) {
      const res = await invokeJson(app, method, path, {});
      expect(res.status).toBe(401);
    }
    expect(site.rollbackDeploy).not.toHaveBeenCalled();
    expect(site.unpublishSite).not.toHaveBeenCalled();
  });
});
