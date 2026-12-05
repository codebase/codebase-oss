import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  getProject: vi.fn(),
  artifactExists: vi.fn(),
}));
const mockEnv = vi.hoisted(() => ({ PUBLISHED_SITES_ENABLED: true, PUBLISHED_SITES_DOMAIN: 'apps.example' }));

vi.mock('../lib/env.js', () => ({ env: mockEnv }));
vi.mock('../lib/convexClient.js', () => ({ convexQuery: mocks.convexQuery, convexMutation: mocks.convexMutation }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: mocks.getProject } }));
vi.mock('../services/cdnPublishService.js', () => ({ publishedArtifactExists: mocks.artifactExists }));
const INTERNAL = {
  deploy: {
    getDeploymentByDeployId: 'deploy.getDeploymentByDeployId',
    listDeployments: 'deploy.listDeployments',
    recordDeployment: 'deploy.recordDeployment',
  },
  projectDomains: { registerAuto: 'projectDomains.registerAuto', unpublishAuto: 'projectDomains.unpublishAuto' },
};
vi.mock('../../convex/_generated/api.js', () => ({ api: {}, internal: INTERNAL }));
vi.mock('/convex/_generated/api.js', () => ({ api: {}, internal: INTERNAL }));

import { listProjectDeploys, rollbackDeploy, unpublishSite } from '../services/codebaseSiteService.js';

const target = {
  deployId: 'cb-p1-100',
  userId: 'u1',
  projectId: 'p1',
  provider: 'codebase',
  status: 'ready',
  url: 'https://p1.apps.example',
  cdnPrefix: 'sites/p1/cb-p1-100',
  fileCount: 3,
  totalBytes: 900,
};

beforeEach(() => {
  mockEnv.PUBLISHED_SITES_ENABLED = true;
  mocks.convexQuery.mockReset().mockResolvedValue(target);
  mocks.convexMutation.mockReset().mockResolvedValue(null);
  mocks.getProject.mockReset().mockResolvedValue({ id: 'p1', userId: 'u1' });
  mocks.artifactExists.mockReset().mockResolvedValue(true);
});

describe('rollbackDeploy', () => {
  it('re-points the auto host at the earlier artifact and records a rollback row', async () => {
    const result = await rollbackDeploy({ userId: 'u1', deployId: 'cb-p1-100' });

    expect(mocks.artifactExists).toHaveBeenCalledWith('sites/p1/cb-p1-100');
    expect(mocks.convexMutation).toHaveBeenNthCalledWith(1, 'projectDomains.registerAuto', {
      projectId: 'p1', userId: 'u1', hostname: 'p1.apps.example', cdnPrefix: 'sites/p1/cb-p1-100',
    });
    expect(mocks.convexMutation).toHaveBeenNthCalledWith(2, 'deploy.recordDeployment', expect.objectContaining({
      projectId: 'p1', userId: 'u1', provider: 'codebase', status: 'ready', url: 'https://p1.apps.example',
      cdnPrefix: 'sites/p1/cb-p1-100', rolledBackFrom: 'cb-p1-100', fileCount: 3, totalBytes: 900,
    }));
    expect(result).toMatchObject({ provider: 'codebase', status: 'ready', url: 'https://p1.apps.example', rolledBackFrom: 'cb-p1-100' });
    expect(result.deployId).toMatch(/^cb-p1-\d+$/);
    expect(result.deployId).not.toBe('cb-p1-100');
  });

  it.each([
    ['a missing deploy', null, 404],
    ["another user's deploy", { ...target, userId: 'u2' }, 404],
    ['a third-party deploy', { ...target, provider: 'vercel' }, 400],
    ['a failed deploy', { ...target, status: 'error' }, 409],
    ['a publish still building', { ...target, status: 'building', cdnPrefix: undefined }, 409],
    ['a deploy with no artifact', { ...target, cdnPrefix: undefined }, 409],
    ["an artifact outside the project's prefix", { ...target, cdnPrefix: 'sites/p2/cb-p2-1' }, 409],
  ])('refuses %s', async (_label, row, status) => {
    mocks.convexQuery.mockResolvedValueOnce(row);
    await expect(rollbackDeploy({ userId: 'u1', deployId: 'cb-p1-100' })).rejects.toMatchObject({ status });
    expect(mocks.convexMutation).not.toHaveBeenCalled();
  });

  it('refuses when the project now belongs to someone else', async () => {
    mocks.getProject.mockResolvedValueOnce({ id: 'p1', userId: 'u9' });
    await expect(rollbackDeploy({ userId: 'u1', deployId: 'cb-p1-100' })).rejects.toMatchObject({ status: 404 });
    expect(mocks.convexMutation).not.toHaveBeenCalled();
  });

  it('refuses when retention already deleted the files', async () => {
    mocks.artifactExists.mockResolvedValueOnce(false);
    await expect(rollbackDeploy({ userId: 'u1', deployId: 'cb-p1-100' }))
      .rejects.toMatchObject({ status: 409, code: 'ARTIFACT_PRUNED' });
    expect(mocks.convexMutation).not.toHaveBeenCalled();
  });

  it('refuses a taken-down site', async () => {
    mocks.convexMutation.mockRejectedValueOnce(new Error('Hostname "p1.apps.example" has been taken down'));
    await expect(rollbackDeploy({ userId: 'u1', deployId: 'cb-p1-100' }))
      .rejects.toMatchObject({ status: 409, code: 'SITE_SUSPENDED' });
    expect(mocks.convexMutation).toHaveBeenCalledTimes(1);
  });

  it('lets an admin key roll back any deploy', async () => {
    mocks.convexQuery.mockResolvedValueOnce({ ...target, userId: 'u2' });
    mocks.getProject.mockResolvedValueOnce({ id: 'p1', userId: 'u2' });
    await expect(rollbackDeploy({ userId: 'admin', deployId: 'cb-p1-100', isAdmin: true })).resolves.toMatchObject({ status: 'ready' });
    expect(mocks.convexMutation).toHaveBeenCalledWith('projectDomains.registerAuto', expect.objectContaining({ userId: 'u2' }));
  });
});

describe('unpublishSite', () => {
  it('stops serving the owner\'s hosted site', async () => {
    mocks.convexMutation.mockResolvedValueOnce({ unpublished: true });
    await expect(unpublishSite({ userId: 'u1', projectId: 'p1' })).resolves.toEqual({ projectId: 'p1', unpublished: true });
    expect(mocks.convexMutation).toHaveBeenCalledWith('projectDomains.unpublishAuto', { projectId: 'p1' });
  });

  it('answers 404 for a project the caller does not own', async () => {
    mocks.getProject.mockResolvedValueOnce({ id: 'p1', userId: 'u2' });
    await expect(unpublishSite({ userId: 'u1', projectId: 'p1' })).rejects.toMatchObject({ status: 404 });
    expect(mocks.convexMutation).not.toHaveBeenCalled();
  });
});

describe('listProjectDeploys', () => {
  it('returns the owner\'s history without storage internals', async () => {
    mocks.convexQuery.mockResolvedValueOnce([
      { ...target, _id: 'row1', createdAt: 5, completedAt: 6, live: true, providerSiteId: 'secret-site' },
    ]);
    const rows = await listProjectDeploys({ userId: 'u1', projectId: 'p1', limit: 5 });
    expect(mocks.convexQuery).toHaveBeenCalledWith('deploy.listDeployments', { projectId: 'p1', limit: 5 });
    expect(rows).toEqual([{
      deployId: 'cb-p1-100', provider: 'codebase', status: 'ready', url: 'https://p1.apps.example',
      createdAt: 5, completedAt: 6, live: true, fileCount: 3, totalBytes: 900,
    }]);
  });

  it('shows a building publish, a failed one with its code, and a stale one as interrupted', async () => {
    const now = Date.now();
    mocks.convexQuery.mockResolvedValueOnce([
      { deployId: 'cb-p1-3', provider: 'codebase', status: 'building', createdAt: now - 1000, live: false },
      { deployId: 'cb-p1-2', provider: 'codebase', status: 'error', error: 'The production build failed: x', errorCode: 'BUILD_FAILED', detail: '{}', createdAt: now - 5000, live: false },
      { deployId: 'cb-p1-1', provider: 'codebase', status: 'building', createdAt: now - 3 * 60 * 60 * 1000, live: false },
    ]);
    const rows = await listProjectDeploys({ userId: 'u1', projectId: 'p1' });
    expect(rows[0]).toMatchObject({ deployId: 'cb-p1-3', status: 'building' });
    expect(rows[0]).not.toHaveProperty('code');
    expect(rows[1]).toMatchObject({ status: 'error', code: 'BUILD_FAILED', error: 'The production build failed: x' });
    expect(rows[1]).not.toHaveProperty('detail');
    expect(rows[2]).toMatchObject({ status: 'error', code: 'interrupted', error: expect.stringMatching(/stopped before it finished/) });
  });

  it('answers 404 for a project the caller does not own', async () => {
    mocks.getProject.mockResolvedValueOnce(null);
    await expect(listProjectDeploys({ userId: 'u1', projectId: 'p1' })).rejects.toMatchObject({ status: 404 });
  });
});
