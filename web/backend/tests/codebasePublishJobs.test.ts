import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexMutation: vi.fn(),
  convexQuery: vi.fn(),
  preparePublish: vi.fn(),
  precheckPublish: vi.fn(),
  deployToCodebase: vi.fn(),
  precheckCodebaseHosting: vi.fn(),
  cleanup: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({ convexMutation: mocks.convexMutation, convexQuery: mocks.convexQuery }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../services/publishGate.js', () => ({ preparePublish: mocks.preparePublish, precheckPublish: mocks.precheckPublish }));
vi.mock('../services/codebaseDeployProvider.js', () => ({
  deployToCodebase: mocks.deployToCodebase,
  precheckCodebaseHosting: mocks.precheckCodebaseHosting,
}));
const convexApi = vi.hoisted(() => ({
  internal: { deploy: { recordDeployment: 'deploy.recordDeployment', updateDeploymentStatus: 'deploy.updateDeploymentStatus', getDeploymentByDeployId: 'deploy.getDeploymentByDeployId' } },
}));
vi.mock('../../convex/_generated/api.js', () => convexApi);
vi.mock('/convex/_generated/api.js', () => convexApi);

import { drainCodebasePublishes, scrubPaths, startCodebasePublish, summariseBuildLog } from '../services/codebasePublishJobs.js';
import { codebaseDeployView, isPublishActive } from '../services/codebaseDeployStatus.js';

const START = { userId: 'u1', projectId: 'p1', project: { id: 'p1' }, projectDir: '/srv/projects/p1', name: 'App', pollBase: '/api/v1/deploys/codebase' };

/** Make builds wait until the returned release is called. */
function holdBuilds() {
  const waiting: Array<() => void> = [];
  mocks.preparePublish.mockImplementation(() => new Promise((resolve) => {
    waiting.push(() => resolve({ publishDir: '/tmp/stage', cleanup: mocks.cleanup }));
  }));
  return { waiting, releaseAll: () => waiting.splice(0).forEach((release) => release()) };
}

function updates() {
  return mocks.convexMutation.mock.calls.filter(([fn]) => fn === 'deploy.updateDeploymentStatus').map(([, args]) => args);
}

beforeEach(() => {
  for (const fn of Object.values(mocks)) fn.mockReset();
  mocks.convexMutation.mockResolvedValue(null);
  mocks.precheckPublish.mockResolvedValue(null);
  mocks.precheckCodebaseHosting.mockResolvedValue(undefined);
  mocks.cleanup.mockResolvedValue(undefined);
  mocks.preparePublish.mockResolvedValue({ publishDir: '/tmp/stage/dist', exactRoot: true, cleanup: mocks.cleanup });
  mocks.deployToCodebase.mockResolvedValue({ deployId: 'x', status: 'ready', url: 'https://p1.codebase.guru' });
});

afterEach(async () => {
  await drainCodebasePublishes();
  delete process.env.CODEBASE_PUBLISH_CONCURRENCY;
  delete process.env.CODEBASE_PUBLISH_STALE_MS;
});

describe('startCodebasePublish', () => {
  it('records a building row and answers 202 before the build runs', async () => {
    let releaseBuild: () => void = () => {};
    mocks.preparePublish.mockImplementation(() => new Promise((resolve) => {
      releaseBuild = () => resolve({ publishDir: '/tmp/stage/dist', exactRoot: true, cleanup: mocks.cleanup });
    }));

    const started = await startCodebasePublish(START);

    expect(started.status).toBe(202);
    expect(started.body).toEqual({
      deployId: expect.stringMatching(/^cb-p1-\d+$/),
      provider: 'codebase',
      status: 'building',
      poll: `/api/v1/deploys/codebase/${started.body.deployId}`,
    });
    expect(mocks.convexMutation).toHaveBeenCalledWith('deploy.recordDeployment', {
      projectId: 'p1', userId: 'u1', provider: 'codebase', deployId: started.body.deployId, status: 'building',
    });
    expect(mocks.deployToCodebase).not.toHaveBeenCalled();
    expect(isPublishActive(started.body.deployId)).toBe(true);

    releaseBuild();
    await drainCodebasePublishes();

    expect(mocks.deployToCodebase).toHaveBeenCalledWith({
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/stage/dist', exactRoot: true, name: 'App', project: { id: 'p1' }, deployId: started.body.deployId,
    });
    expect(mocks.cleanup).toHaveBeenCalled();
    expect(isPublishActive(started.body.deployId)).toBe(false);
  });

  it('keeps the synchronous refusals synchronous and records nothing', async () => {
    mocks.precheckPublish.mockResolvedValueOnce({ status: 422, body: { code: 'NEXT_SERVER_FEATURES', error: 'needs a server', files: [] } });
    expect(await startCodebasePublish(START)).toMatchObject({ status: 422, body: { code: 'NEXT_SERVER_FEATURES' } });

    mocks.precheckCodebaseHosting.mockRejectedValueOnce(Object.assign(new Error('taken down'), { code: 'SITE_SUSPENDED', status: 409 }));
    await expect(startCodebasePublish(START)).rejects.toMatchObject({ code: 'SITE_SUSPENDED' });

    expect(mocks.convexMutation).not.toHaveBeenCalled();
    // Neither refusal leaves the project locked.
    expect((await startCodebasePublish(START)).status).toBe(202);
  });

  it('refuses a second publish of the same project while one runs, pointing at it', async () => {
    const held = holdBuilds();
    const first = await startCodebasePublish(START);
    const second = await startCodebasePublish(START);
    expect(second).toEqual({
      status: 409,
      body: expect.objectContaining({ code: 'PUBLISH_IN_PROGRESS', deployId: first.body.deployId, poll: first.body.poll }),
    });
    await new Promise((r) => setTimeout(r, 0));
    held.releaseAll();
    await drainCodebasePublishes();
    expect((await startCodebasePublish(START)).status).toBe(202);
    held.releaseAll();
  });

  it('does not start a publish it could not record', async () => {
    mocks.convexMutation.mockRejectedValueOnce(new Error('convex down'));
    await expect(startCodebasePublish(START)).rejects.toMatchObject({ status: 503, code: 'DEPLOY_RECORD_UNAVAILABLE' });
    expect(mocks.preparePublish).not.toHaveBeenCalled();
  });

  it('runs no more publishes at once than the concurrency limit', async () => {
    process.env.CODEBASE_PUBLISH_CONCURRENCY = '1';
    const held = holdBuilds();
    await startCodebasePublish({ ...START, projectId: 'a' });
    await startCodebasePublish({ ...START, projectId: 'b' });
    await new Promise((r) => setTimeout(r, 0));
    expect(mocks.preparePublish).toHaveBeenCalledTimes(1);
    held.releaseAll();
    await new Promise((r) => setTimeout(r, 0));
    expect(mocks.preparePublish).toHaveBeenCalledTimes(2);
    held.releaseAll();
  });
});

describe('background failures', () => {
  it('records a build failure with a summarised, path-free log', async () => {
    mocks.preparePublish.mockResolvedValueOnce({
      refusal: {
        status: 400,
        body: {
          code: 'BUILD_FAILED',
          error: 'The production build failed.',
          buildError: 'vite v5\ntransforming...\n/srv/staging/codebase-publish-Ab12/src/App.tsx:3:8: ERROR: Could not resolve "./Missing"\n    at /srv/backend/node_modules/esbuild/lib/main.js:1:1\nBuild failed with 1 error',
        },
      },
    });
    const started = await startCodebasePublish(START);
    await drainCodebasePublishes();

    const [update] = updates();
    expect(update).toMatchObject({ deployId: started.body.deployId, status: 'error', errorCode: 'BUILD_FAILED' });
    expect(update.error).toBe('The production build failed: src/App.tsx:3:8: ERROR: Could not resolve "./Missing"');
    const detail = JSON.parse(update.detail);
    expect(detail.buildError).toContain('Build failed with 1 error');
    expect(detail.buildError).not.toMatch(/\/srv\//);
    expect(mocks.deployToCodebase).not.toHaveBeenCalled();
  });

  it('records failed launch checks by name', async () => {
    const checklist = { canPublish: false, checks: [{ name: 'Wallet chain matches app', status: 'fail', detail: 'drift' }, { name: 'Mobile', status: 'pass' }] };
    mocks.preparePublish.mockResolvedValueOnce({ refusal: { status: 400, body: { error: 'This build is not ready to publish.', checklist } } });
    await startCodebasePublish(START);
    await drainCodebasePublishes();

    const [update] = updates();
    expect(update).toMatchObject({ status: 'error', errorCode: 'LAUNCH_CHECKS_FAILED', error: 'This build is not ready to publish. Failed: Wallet chain matches app.' });
    expect(JSON.parse(update.detail)).toEqual({ checklist });
  });

  it('keeps a provider refusal readable and hides an unexpected crash', async () => {
    mocks.deployToCodebase.mockRejectedValueOnce(Object.assign(new Error('Stable Codebase hosting could not be registered.'), { code: 'DOMAIN_REGISTRATION_FAILED' }));
    await startCodebasePublish(START);
    await drainCodebasePublishes();
    expect(updates()[0]).toMatchObject({ errorCode: 'DOMAIN_REGISTRATION_FAILED', error: 'Stable Codebase hosting could not be registered.' });

    mocks.convexMutation.mockClear();
    mocks.deployToCodebase.mockRejectedValueOnce(new Error("ENOENT: no such file, open '/srv/staging/codebase-publish-x/dist/index.html'"));
    await startCodebasePublish(START);
    await drainCodebasePublishes();
    expect(updates()[0]).toMatchObject({ errorCode: 'PUBLISH_FAILED' });
    expect(updates()[0].error).not.toMatch(/srv|ENOENT/);
    expect(mocks.cleanup).toHaveBeenCalledTimes(2);
  });

  it('falls back to the basic fields when Convex refuses the new ones', async () => {
    mocks.preparePublish.mockResolvedValueOnce({ refusal: { status: 400, body: { code: 'NO_PUBLISHABLE_OUTPUT', error: 'No index.html' } } });
    mocks.convexMutation.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'deploy.updateDeploymentStatus' && 'errorCode' in args) throw new Error('ArgumentValidationError: errorCode');
      return null;
    });
    const started = await startCodebasePublish(START);
    await drainCodebasePublishes();
    expect(updates()[1]).toEqual({ deployId: started.body.deployId, status: 'error', error: 'No index.html' });
  });
});

describe('summaries', () => {
  it('scrubs server paths but leaves URLs alone', () => {
    expect(scrubPaths('at /build/src/main.ts:1 see https://x.dev/a/b and (/home/app/deep/file.js)'))
      .toBe('at src/main.ts:1 see https://x.dev/a/b and (deep/file.js)');
  });

  it('heads a build summary with the first error line', () => {
    expect(summariseBuildLog('ok\nwarn: thing\nError: boom\nmore').headline).toBe('Error: boom');
    expect(summariseBuildLog('').headline).toBe('');
  });
});

describe('stale publishes', () => {
  const row = (fields: Record<string, unknown>) => ({ deployId: 'cb-p1-1', provider: 'codebase', userId: 'u1', projectId: 'p1', createdAt: Date.now(), ...fields });

  it('never calls a publish this process is still running interrupted', async () => {
    process.env.CODEBASE_PUBLISH_STALE_MS = '1';
    const held = holdBuilds();
    const started = await startCodebasePublish(START);
    await new Promise((r) => setTimeout(r, 5));
    expect(codebaseDeployView(row({ deployId: started.body.deployId, status: 'building', createdAt: Date.now() - 60_000 })).status).toBe('building');
    held.releaseAll();
  });
});
