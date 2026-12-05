/**
 * Signing a published Base app's Farcaster manifest is the owner's step; the
 * platform validates the pasted association against the published domain,
 * stores it, and rewrites the live manifest in place without a rebuild.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  readPublishedSiteObject: vi.fn(),
  putPublishedSiteFile: vi.fn(),
  getProject: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({ convexQuery: mocks.convexQuery, convexMutation: mocks.convexMutation }));
vi.mock('../services/cdnPublishService.js', () => ({
  readPublishedSiteObject: mocks.readPublishedSiteObject,
  putPublishedSiteFile: mocks.putPublishedSiteFile,
  publishToCdn: vi.fn(),
  publishOgImageToCdn: vi.fn(),
  isCdnConfigured: () => true,
}));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: mocks.getProject } }));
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
    projects: { getInternal: 'projects.getInternal', setFarcasterAccountAssociation: 'projects.setFarcasterAccountAssociation' },
    projectDomains: { listByProject: 'projectDomains.listByProject' },
  },
};
vi.mock('../../convex/_generated/api.js', () => INTERNAL);
vi.mock('/convex/_generated/api.js', () => INTERNAL);

import { clearFarcasterAssociation, farcasterAssociationStatus, setFarcasterAssociation } from '../services/farcasterAssociationService.js';
import deployRouter from '../routes/deploy.js';
import { invokeJson } from './helpers/expressHarness.js';

const HOST = 'p1.codebase.guru';
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const association = (domain = HOST) => ({ header: b64({ fid: 42, type: 'custody', key: '0x1' }), payload: b64({ domain }), signature: 'c2ln' });
const LIVE_MANIFEST = { miniapp: { version: '1', name: 'App', homeUrl: `https://${HOST}/` }, frame: { version: '1', name: 'App', homeUrl: `https://${HOST}/` } };

function convexState({ stored = null, binding = true }: { stored?: any; binding?: boolean } = {}) {
  mocks.convexQuery.mockImplementation(async (fn: string) => {
    if (fn === 'projects.getInternal') return { projectId: 'p1', farcasterAccountAssociation: stored };
    if (fn === 'projectDomains.listByProject') return binding ? [{ hostname: HOST, cdnPrefix: 'sites/p1/cb-1' }, { hostname: 'custom.example', cdnPrefix: null }] : [];
    throw new Error(`unexpected query ${fn}`);
  });
}

beforeEach(() => {
  mocks.convexQuery.mockReset();
  mocks.convexMutation.mockReset().mockResolvedValue({ signed: true });
  mocks.readPublishedSiteObject.mockReset().mockResolvedValue({ body: Buffer.from(JSON.stringify(LIVE_MANIFEST)) });
  mocks.putPublishedSiteFile.mockReset().mockResolvedValue({ key: 'sites/p1/cb-1/.well-known/farcaster.json' });
  mocks.getProject.mockReset().mockResolvedValue({ id: 'p1', userId: 'owner', scaffoldId: 'scaffold-base' });
  convexState();
});

describe('farcasterAssociationStatus', () => {
  it('reports the domain, the manifest URL, the signing tool and whether a valid association is stored', async () => {
    convexState({ stored: association() });
    expect(await farcasterAssociationStatus({ projectId: 'p1' })).toEqual({
      domain: HOST,
      manifestUrl: `https://${HOST}/.well-known/farcaster.json`,
      signTool: 'https://farcaster.xyz/~/developers/mini-apps/manifest',
      signed: true,
      fid: 42,
      live: true,
    });
    convexState({ stored: association('other.example'), binding: false });
    expect(await farcasterAssociationStatus({ projectId: 'p1' })).toMatchObject({ signed: false, fid: null, live: false });
  });
});

describe('setFarcasterAssociation', () => {
  it('refuses an association signed for another domain without storing anything', async () => {
    const result = await setFarcasterAssociation({ projectId: 'p1', userId: 'owner', association: association('evil.example') });
    expect(result.status).toBe(400);
    expect(result.body.error).toMatch(/evil\.example/);
    expect(mocks.convexMutation).not.toHaveBeenCalled();
    expect(mocks.putPublishedSiteFile).not.toHaveBeenCalled();
  });

  it('stores the three parts and rewrites only the live manifest, keeping its other fields', async () => {
    const pasted = { ...association(), extra: 'ignored' };
    const result = await setFarcasterAssociation({ projectId: 'p1', userId: 'owner', association: pasted });

    expect(result).toMatchObject({ status: 200, body: { signed: true, fid: 42, live: true, republished: true, needsPublish: false } });
    expect(mocks.convexMutation).toHaveBeenCalledWith('projects.setFarcasterAccountAssociation', {
      projectId: 'p1', userId: 'owner', association: association(),
    });
    expect(mocks.readPublishedSiteObject).toHaveBeenCalledWith('sites/p1/cb-1/.well-known/farcaster.json');
    const write = mocks.putPublishedSiteFile.mock.calls[0][0];
    expect(write).toMatchObject({ cdnPrefix: 'sites/p1/cb-1', relativePath: '.well-known/farcaster.json', contentType: 'application/json' });
    expect(JSON.parse(write.content.toString())).toEqual({ accountAssociation: association(), ...LIVE_MANIFEST });
  });

  it('stores the association but reports needsPublish when the site has no manifest yet', async () => {
    const missing = Object.assign(new Error('missing'), { name: 'NoSuchKey' });
    mocks.readPublishedSiteObject.mockRejectedValueOnce(missing);
    const result = await setFarcasterAssociation({ projectId: 'p1', userId: 'owner', association: association() });
    expect(result.body).toMatchObject({ signed: true, republished: false, needsPublish: true, live: false });
    expect(mocks.convexMutation).toHaveBeenCalledTimes(1);
    expect(mocks.putPublishedSiteFile).not.toHaveBeenCalled();

    convexState({ binding: false });
    const unpublished = await setFarcasterAssociation({ projectId: 'p1', userId: 'owner', association: association() });
    expect(unpublished.body).toMatchObject({ signed: true, needsPublish: true });
  });
});

describe('clearFarcasterAssociation', () => {
  it('clears the stored parts and drops accountAssociation from the live manifest', async () => {
    mocks.readPublishedSiteObject.mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ accountAssociation: association(), ...LIVE_MANIFEST })) });
    const result = await clearFarcasterAssociation({ projectId: 'p1', userId: 'owner' });
    expect(result.body).toMatchObject({ signed: false, fid: null, republished: true });
    expect(mocks.convexMutation).toHaveBeenCalledWith('projects.setFarcasterAccountAssociation', { projectId: 'p1', userId: 'owner' });
    expect(JSON.parse(mocks.putPublishedSiteFile.mock.calls[0][0].content.toString())).toEqual(LIVE_MANIFEST);
  });
});

describe('/api/deploy/codebase/:projectId/farcaster', () => {
  const app = express();
  app.use(express.json());
  app.use(deployRouter);
  const owner = { 'x-test-user': 'owner' };

  it('is owner-only and answers 404 for anyone else', async () => {
    const stranger = await invokeJson(app, 'GET', '/api/deploy/codebase/p1/farcaster', { headers: { 'x-test-user': 'stranger' } });
    expect(stranger.status).toBe(404);
    const anonymous = await invokeJson(app, 'PUT', '/api/deploy/codebase/p1/farcaster', { body: association() });
    expect(anonymous.status).toBe(401);
    expect(mocks.convexMutation).not.toHaveBeenCalled();
  });

  it('reads the state, accepts the pasted object bare or wrapped, and clears it', async () => {
    const status = await invokeJson(app, 'GET', '/api/deploy/codebase/p1/farcaster', { headers: owner });
    expect(status.status).toBe(200);
    expect(status.json).toMatchObject({ domain: HOST, signed: false, live: true });

    const wrapped = await invokeJson(app, 'PUT', '/api/deploy/codebase/p1/farcaster', { headers: owner, body: { accountAssociation: association() } });
    expect(wrapped.status).toBe(200);
    expect(wrapped.json).toMatchObject({ signed: true, fid: 42, republished: true });

    const bad = await invokeJson(app, 'PUT', '/api/deploy/codebase/p1/farcaster', { headers: owner, body: { ...association(), signature: 'not base64url!' } });
    expect(bad.status).toBe(400);
    expect((bad.json as any).error).toMatch(/signature/);

    const cleared = await invokeJson(app, 'DELETE', '/api/deploy/codebase/p1/farcaster', { headers: owner });
    expect(cleared.status).toBe(200);
    expect(cleared.json).toMatchObject({ signed: false });
  });
});
