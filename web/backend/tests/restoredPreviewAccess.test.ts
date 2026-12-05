import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { encode } from '@auth/core/jwt';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(async () => null),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: mocks.query,
  convexMutation: mocks.mutation,
  isConvexAvailable: () => true,
}));
vi.mock('../agent/conversationFile.js', () => ({
  readConversationFile: vi.fn(async () => null),
  writeConversationFile: vi.fn(async () => undefined),
  appendToConversationFile: vi.fn(async () => undefined),
}));
vi.mock('../lib/sessionStore.js', () => ({
  storeSession: vi.fn(async () => undefined),
  removeSession: vi.fn(async () => undefined),
  touchSessionRedis: vi.fn(async () => undefined),
}));
vi.mock('../agent/sessionCheckpoint.js', () => ({
  hydrateManagerFromCheckpoint: vi.fn(),
  getGlobalCheckpointStore: () => ({ load: vi.fn(async () => null) }),
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import { restoreSession, sessions } from '../agent/sessionManager.js';
import { projectService } from '../services/projectService.js';
import projectRoutes from '../routes/projects.js';
import { verifyPreviewToken } from '../lib/previewAccess.js';

const projectId = 'a1b2c3d4';
const sessionId = 'restored-preview-session';
const owner = 'owner@example.test';
const cookieName = '__Secure-next-auth.session-token';
let root: string;
let projectDir: string;
let originalRoot: string;
let server: http.Server;
let base: string;

async function mint(userId?: string) {
  const token = userId ? await encode({
    token: { email: userId, sub: userId },
    secret: 'restored-preview-session-secret', salt: cookieName,
  }) : null;
  return fetch(`${base}/project/${projectId}/preview-token`, {
    method: 'POST',
    headers: token ? { Cookie: `${cookieName}=${token}` } : {},
  });
}

async function fixture(source: 'Convex' | 'disk', persistedOwner: string | undefined = owner) {
  const metadata = {
    id: projectId, uuid: 'project-uuid', sessionId, userId: persistedOwner,
    name: 'Reading list', scaffoldId: 'scaffold-vanilla', status: 'completed',
    model: 'd4f', createdAt: new Date().toISOString(),
  };
  await writeFile(path.join(projectDir, '.codebase-metadata.json'), JSON.stringify(metadata));
  mocks.query.mockResolvedValue(source === 'Convex' ? {
    sessionId, projectId, userId: persistedOwner,
    projectDir: path.relative(projectService.baseOutputDir, projectDir),
    state: 'idle', model: 'd4f', lastActivity: Date.now(),
  } : null);
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'restored-preview-'));
  projectDir = path.join(root, 'generated-projects', owner, 'reading-list');
  await mkdir(projectDir, { recursive: true });
  originalRoot = projectService.baseOutputDir;
  projectService.baseOutputDir = path.join(root, 'generated-projects');
  projectService.projectsMetadata.clear();
  sessions.clear();
  mocks.query.mockReset();
  mocks.mutation.mockClear();
  vi.spyOn(process, 'cwd').mockReturnValue(root);
  vi.stubEnv('NEXTAUTH_SECRET', 'restored-preview-session-secret');
  vi.stubEnv('PREVIEW_TOKEN_SECRET', 'restored-preview-token-secret');
  vi.stubEnv('PREVIEW_DOMAIN', 'codebase.tools');
  const app = express();
  app.use(projectRoutes);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  sessions.clear();
  projectService.projectsMetadata.clear();
  projectService.baseOutputDir = originalRoot;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe.each(['Convex', 'disk'] as const)('%s restore then real preview-token route', (source) => {
  it('retains the owner through restoration and mints a project-bound token', async () => {
    await fixture(source);
    const restored = await restoreSession(sessionId, owner);
    expect(restored?.entry.userId).toBe(owner);
    expect(projectService.projectsMetadata.get(projectId)?.userId).toBe(owner);
    const response = await mint(owner);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(verifyPreviewToken(projectId, body.token)).toBe(true);
    expect(verifyPreviewToken('another-project', body.token)).toBe(false);
  });

  it('still denies other users and unauthenticated visitors after restoration', async () => {
    await fixture(source);
    await restoreSession(sessionId, owner);
    expect((await mint('stranger@example.test')).status).toBe(404);
    expect((await mint()).status).toBe(401);
  });

  it('does not invent project ownership from the connecting caller', async () => {
    await fixture(source, '');
    await restoreSession(sessionId, owner);
    expect(projectService.projectsMetadata.get(projectId)?.userId).toBeFalsy();
    expect((await mint(owner)).status).toBe(404);
  });
});
