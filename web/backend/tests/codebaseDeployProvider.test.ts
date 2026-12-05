import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexMutation: vi.fn(),
  convexQuery: vi.fn(),
  publishToCdn: vi.fn(),
  publishOgImageToCdn: vi.fn(),
  pruneProjectSiteDeploys: vi.fn(),
}));
const mockEnv = vi.hoisted(() => ({ PUBLISHED_SITES_ENABLED: true, PUBLISHED_SITES_DOMAIN: 'apps.example' }));

vi.mock('../lib/env.js', () => ({ env: mockEnv }));
vi.mock('../lib/convexClient.js', () => ({ convexMutation: mocks.convexMutation, convexQuery: mocks.convexQuery }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../services/cdnPublishService.js', () => ({
  isCdnConfigured: () => true,
  publishToCdn: mocks.publishToCdn,
  publishOgImageToCdn: mocks.publishOgImageToCdn,
  pruneProjectSiteDeploys: mocks.pruneProjectSiteDeploys,
}));
vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  // projectDomains is internal-only (see convexSensitiveInternal); the
  // provider registers the binding through the admin-keyed internal call.
  internal: {
    projectDomains: { registerAuto: 'projectDomains.registerAuto', getByHostname: 'projectDomains.getByHostname' },
    projects: { getInternal: 'projects.getInternal' },
    deploy: { recordDeployment: 'deploy.recordDeployment', updateDeploymentStatus: 'deploy.updateDeploymentStatus', getDeploymentByDeployId: 'deploy.getDeploymentByDeployId', listDeployments: 'deploy.listDeployments' },
  },
}));
vi.mock('/convex/_generated/api.js', () => ({
  api: {},
  // projectDomains is internal-only (see convexSensitiveInternal); the
  // provider registers the binding through the admin-keyed internal call.
  internal: {
    projectDomains: { registerAuto: 'projectDomains.registerAuto', getByHostname: 'projectDomains.getByHostname' },
    projects: { getInternal: 'projects.getInternal' },
    deploy: { recordDeployment: 'deploy.recordDeployment', updateDeploymentStatus: 'deploy.updateDeploymentStatus', getDeploymentByDeployId: 'deploy.getDeploymentByDeployId', listDeployments: 'deploy.listDeployments' },
  },
}));

import { deployToCodebase, pollCodebase } from '../services/codebaseDeployProvider.js';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const extraFilesOf = () => (mocks.publishToCdn.mock.calls[0][3].extraFiles || []) as Array<{ relativePath: string; content: Buffer }>;

beforeEach(() => {
  mockEnv.PUBLISHED_SITES_ENABLED = true;
  mocks.convexMutation.mockReset().mockResolvedValue(null);
  mocks.convexQuery.mockReset().mockResolvedValue(null);
  mocks.publishToCdn.mockReset().mockResolvedValue({
    prefix: 'sites/p1/d1',
    publicUrl: 'https://cdn.example/sites/p1/d1/index.html',
    fileCount: 2,
    totalBytes: 2048,
  });
  mocks.pruneProjectSiteDeploys.mockReset().mockResolvedValue({ deletedPrefixes: [], deletedCount: 0 });
  mocks.publishOgImageToCdn.mockReset().mockResolvedValue({
    publicUrl: 'https://cdn.example/og.png',
    key: 'og.png',
  });
});

describe('Codebase deploy provider', () => {
  it('fails before uploading when the wildcard serving edge is disabled', async () => {
    mockEnv.PUBLISHED_SITES_ENABLED = false;

    await expect(deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1' }))
      .rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    expect(mocks.publishToCdn).not.toHaveBeenCalled();
  });

  it('returns the wildcard stable hostname after the domain binding succeeds', async () => {
    const result = await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App' });

    expect(result.url).toBe('https://p1.apps.example');
    expect(result.status).toBe('ready');
    expect(mocks.publishToCdn).toHaveBeenCalledWith('/tmp/p1', 'p1', expect.stringMatching(/^cb-p1-/), {
      socialMetadata: {
        title: 'App',
        description: 'Live at p1.apps.example',
        imageUrl: 'https://cdn.example/og.png',
        url: 'https://p1.apps.example',
      },
    });
    expect(mocks.convexMutation).toHaveBeenCalledWith('projectDomains.registerAuto', expect.objectContaining({
      projectId: 'p1',
      hostname: 'p1.apps.example',
      cdnPrefix: 'sites/p1/d1',
    }));
  });

  it('publishes no Farcaster manifest for a non-Base project', async () => {
    await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App', project: { scaffoldId: 'scaffold-react' } });
    expect(mocks.publishToCdn.mock.calls[0][3]).not.toHaveProperty('extraFiles');
    expect(mocks.convexQuery).not.toHaveBeenCalledWith('projects.getInternal', expect.anything());
  });

  it('publishes the domain manifest and mini-app images next to a Base app build', async () => {
    const result = await deployToCodebase({
      userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1-does-not-exist', name: 'Tip Jar',
      project: { scaffoldId: 'scaffold-base', metadata: { recipe: 'payments', originalPrompt: 'a tip page for my music' } },
    });

    const files = extraFilesOf();
    expect(files.map((f) => f.relativePath)).toEqual(['farcaster-icon.png', 'splash.png', 'embed.png', '.well-known/farcaster.json']);
    const manifest = JSON.parse(files[3].content.toString());
    expect(manifest).not.toHaveProperty('accountAssociation');
    expect(manifest.miniapp).toMatchObject({
      name: 'Tip Jar',
      homeUrl: 'https://p1.apps.example/',
      iconUrl: 'https://p1.apps.example/farcaster-icon.png',
      splashImageUrl: 'https://p1.apps.example/splash.png',
      imageUrl: 'https://p1.apps.example/embed.png',
      primaryCategory: 'finance',
      description: 'a tip page for my music',
      ogImageUrl: 'https://cdn.example/og.png',
      requiredChains: ['eip155:8453'],
      canonicalDomain: 'p1.apps.example',
    });
    expect(mocks.convexQuery).toHaveBeenCalledWith('projects.getInternal', { projectId: 'p1' });
    expect(result.farcaster).toEqual({ manifestUrl: 'https://p1.apps.example/.well-known/farcaster.json', domain: 'p1.apps.example', signed: false });
    // The Base.dev form, pre-filled with what this publish serves.
    expect(result.listing).toEqual({
      name: 'Tip Jar',
      tagline: 'Pay on Base',
      description: 'a tip page for my music',
      category: 'finance',
      primaryUrl: 'https://p1.apps.example',
      iconUrl: 'https://p1.apps.example/farcaster-icon.png',
      ogImageUrl: 'https://cdn.example/og.png',
      baseDevUrl: 'https://base.dev',
      limits: { name: 32, tagline: 30, description: 170 },
    });
  });

  it('returns no listing for a non-Base project and a listing without images when the OG step failed', async () => {
    const plain = await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App', project: { scaffoldId: 'scaffold-react' } });
    expect(plain).not.toHaveProperty('listing');

    mocks.publishOgImageToCdn.mockRejectedValueOnce(new Error('sharp unavailable'));
    const base = await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App', project: { scaffoldId: 'scaffold-base', recipe: 'game' } });
    expect(base.listing).toMatchObject({ name: 'App', tagline: 'Play and score on Base', category: 'games', ogImageUrl: null });
    expect(base.listing.iconUrl).toBe('https://p1.apps.example/farcaster-icon.png');
  });

  it('signs the manifest with the stored association only when it names this domain', async () => {
    const association = { header: b64({ fid: 7, type: 'custody', key: '0x1' }), payload: b64({ domain: 'p1.apps.example' }), signature: 'c2ln' };
    const projectRow = (row: unknown) => mocks.convexQuery.mockImplementation(async (fn: string) => (fn === 'projects.getInternal' ? row : null));
    projectRow({ farcasterAccountAssociation: association });
    const signedResult = await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App', project: { scaffoldId: 'scaffold-base' } });
    expect(JSON.parse(extraFilesOf().at(-1)!.content.toString()).accountAssociation).toEqual(association);
    expect(signedResult.farcaster.signed).toBe(true);

    mocks.publishToCdn.mockClear();
    projectRow({ farcasterAccountAssociation: { ...association, payload: b64({ domain: 'elsewhere.example' }) } });
    const unsigned = await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App', project: { scaffoldId: 'scaffold-base' } });
    expect(JSON.parse(extraFilesOf().at(-1)!.content.toString())).not.toHaveProperty('accountAssociation');
    expect(unsigned.farcaster.signed).toBe(false);
  });

  it('fails instead of returning a dead stable URL when domain binding fails', async () => {
    mocks.convexMutation.mockRejectedValueOnce(new Error('convex unavailable'));

    await expect(deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1' }))
      .rejects.toMatchObject({ code: 'DOMAIN_REGISTRATION_FAILED' });
  });

  it('records a finished publish with its artifact so status and history can find it', async () => {
    const result = await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App' });

    expect(mocks.convexMutation).toHaveBeenCalledWith('deploy.recordDeployment', {
      projectId: 'p1',
      userId: 'u1',
      provider: 'codebase',
      deployId: result.deployId,
      status: 'ready',
      url: 'https://p1.apps.example',
      cdnPrefix: 'sites/p1/d1',
      fileCount: 2,
      totalBytes: 2048,
    });
    expect(result).toMatchObject({ fileCount: 2, totalBytes: 2048 });
  });

  it('records a failed publish as an error row', async () => {
    mocks.publishToCdn.mockRejectedValueOnce(new Error('bucket unreachable'));

    await expect(deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1' })).rejects.toThrow('bucket unreachable');
    expect(mocks.convexMutation).toHaveBeenCalledWith('deploy.recordDeployment', expect.objectContaining({
      provider: 'codebase', status: 'error', error: 'bucket unreachable',
    }));
  });

  it('refuses a taken-down site before uploading anything', async () => {
    mocks.convexQuery.mockImplementation(async (fn: string) => (
      fn === 'projectDomains.getByHostname' ? { projectId: 'p1', suspendedAt: 1 } : null
    ));

    await expect(deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1' }))
      .rejects.toMatchObject({ code: 'SITE_SUSPENDED', status: 409 });
    expect(mocks.publishToCdn).not.toHaveBeenCalled();
  });

  it('answers a status poll from the recorded row', async () => {
    mocks.convexQuery.mockResolvedValueOnce({ deployId: 'cb-p1-1', provider: 'codebase', status: 'ready', url: 'https://p1.apps.example', userId: 'u1', createdAt: Date.now() });
    await expect(pollCodebase({ userId: 'u1', deployId: 'cb-p1-1' })).resolves.toEqual({
      status: 'ready', provider: 'codebase', deployId: 'cb-p1-1', url: 'https://p1.apps.example',
    });

    mocks.convexQuery.mockResolvedValueOnce({ deployId: 'cb-p1-2', provider: 'codebase', status: 'error', error: 'build failed', userId: 'u1', createdAt: Date.now() });
    await expect(pollCodebase({ userId: 'u1', deployId: 'cb-p1-2' })).resolves.toEqual({
      status: 'error', provider: 'codebase', deployId: 'cb-p1-2', url: null, code: 'PUBLISH_FAILED', message: 'build failed', error: 'build failed',
    });
  });

  it('finishes an already recorded building row instead of inserting one', async () => {
    await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App', deployId: 'cb-p1-77' });

    expect(mocks.convexMutation).not.toHaveBeenCalledWith('deploy.recordDeployment', expect.anything());
    const [, update] = mocks.convexMutation.mock.calls.find(([fn]) => fn === 'deploy.updateDeploymentStatus')!;
    expect(update).toMatchObject({
      deployId: 'cb-p1-77', status: 'ready', url: 'https://p1.apps.example', cdnPrefix: 'sites/p1/d1', fileCount: 2, totalBytes: 2048,
    });
    expect(JSON.parse(update.detail)).toMatchObject({ hostname: 'p1.apps.example', ogImageUrl: 'https://cdn.example/og.png' });
    expect(mocks.publishToCdn).toHaveBeenCalledWith('/tmp/p1', 'p1', 'cb-p1-77', expect.anything());
  });

  it('leaves the failure of a recorded publish to its caller', async () => {
    mocks.publishToCdn.mockRejectedValueOnce(new Error('upload failed'));
    await expect(deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', deployId: 'cb-p1-78' })).rejects.toThrow('upload failed');
    expect(mocks.convexMutation).not.toHaveBeenCalledWith('deploy.recordDeployment', expect.anything());
    expect(mocks.convexMutation).not.toHaveBeenCalledWith('deploy.updateDeploymentStatus', expect.anything());
  });

  it('keeps the live deploy and the last ten after a successful publish', async () => {
    const history = Array.from({ length: 14 }, (_, i) => ({
      deployId: `cb-p1-${i}`, provider: 'codebase', status: i === 3 ? 'error' : 'ready', cdnPrefix: `sites/p1/old-${i}`,
    }));
    history.push({ deployId: 'v1', provider: 'vercel', status: 'ready', cdnPrefix: undefined } as any);
    mocks.convexQuery.mockImplementation(async (fn: string) => (fn === 'deploy.listDeployments' ? history : null));

    await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1' });

    const { keepPrefixes, projectId } = mocks.pruneProjectSiteDeploys.mock.calls[0][0];
    expect(projectId).toBe('p1');
    expect(keepPrefixes[0]).toBe('sites/p1/d1');
    expect(keepPrefixes.slice(1)).toEqual(['sites/p1/old-0', 'sites/p1/old-1', 'sites/p1/old-2', 'sites/p1/old-4',
      'sites/p1/old-5', 'sites/p1/old-6', 'sites/p1/old-7', 'sites/p1/old-8', 'sites/p1/old-9', 'sites/p1/old-10']);
  });

  it('skips pruning when the history cannot be read, and never fails the publish over it', async () => {
    mocks.convexQuery.mockImplementation(async (fn: string) => {
      if (fn === 'deploy.listDeployments') throw new Error('convex down');
      return null;
    });
    await expect(deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1' })).resolves.toMatchObject({ status: 'ready' });
    expect(mocks.pruneProjectSiteDeploys).not.toHaveBeenCalled();

    mocks.convexQuery.mockReset().mockResolvedValue([]);
    mocks.pruneProjectSiteDeploys.mockRejectedValueOnce(new Error('bucket busy'));
    await expect(deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1' })).resolves.toMatchObject({ status: 'ready' });
  });

  it('publishes an already-staged output root exactly when the gate says so', async () => {
    await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/stage', name: 'App', exactRoot: true });
    expect(mocks.publishToCdn.mock.calls[0][3]).toMatchObject({ exactRoot: true });

    mocks.publishToCdn.mockClear();
    await deployToCodebase({ userId: 'u1', projectId: 'p1', projectDir: '/tmp/p1', name: 'App' });
    expect(mocks.publishToCdn.mock.calls[0][3]).not.toHaveProperty('exactRoot');
  });
});
