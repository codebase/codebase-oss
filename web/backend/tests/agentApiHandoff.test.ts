/**
 * POST /api/agent/build with a self-serve dashboard key builds on the key
 * owner's account and returns what the agent needs to hand the result to
 * that owner: a working preview link, the workspace page, the source zip
 * and a readable failure.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  createSession: vi.fn(),
  runBuildTurn: vi.fn(),
  projectDir: '',
}));

vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...args: any[]) => mocks.createSession(...args),
  persistSession: vi.fn(),
}));
vi.mock('../agent/nativeStreamProcessor.js', () => ({ runBuildTurn: (...args: any[]) => mocks.runBuildTurn(...args) }));
vi.mock('../agent/buildEventSink.js', () => ({ createCollectingBuildEventSink: () => ({ events: [] }) }));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'test-model' }));
vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  planNeedsBackend: () => false,
  detectBackendNeeds: () => false,
  provisionBackend: vi.fn(),
}));
vi.mock('../lib/backendCapability.js', () => ({ ensureBackendCapability: async () => false }));
vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));
vi.mock('../services/scaffoldResolver.js', () => ({ resolveScaffoldFromQA: async () => ({ scaffoldId: 'scaffold-vanilla' }) }));
vi.mock('../services/projectExportService.js', () => ({ appendProjectSource: vi.fn() }));
vi.mock('../ws/agentsmd.js', () => ({ writeAgentsMd: vi.fn() }));
vi.mock('../lib/convexClient.js', () => ({ convexQuery: (...a: any[]) => mocks.convexQuery(...a) }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../middleware/apiKeyAuth.js', () => ({ hashKey: (k: string) => `hash:${k}` }));
vi.mock('../../convex/_generated/api.js', () => ({
  internal: { apiKeys: { getByHash: 'apiKeys.getByHash' } },
}));

import agentRoutes from '../routes/agentApi.js';
// @ts-expect-error JS module without types
import { verifyPreviewToken } from '../lib/previewAccess.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use('/api', agentRoutes);

const ENV = { PREVIEW_DOMAIN: 'codebase.tools', NEXT_PUBLIC_APP_URL: 'https://codebase.design', PREVIEW_TOKEN_SECRET: 'agent-handoff' };
const savedEnv: Record<string, string | undefined> = {};

beforeAll(async () => {
  for (const [key, value] of Object.entries(ENV)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
  mocks.projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agent-handoff-'));
});

afterAll(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await fs.rm(mocks.projectDir, { recursive: true, force: true });
});

let session: any;

beforeEach(() => {
  mocks.convexQuery.mockReset();
  mocks.convexQuery.mockResolvedValue({ userId: 'key-owner', scopes: ['builds:read', 'builds:write'] });
  mocks.createSession.mockReset();
  mocks.createSession.mockImplementation(async ({ userId }: any) => {
    session = { sessionId: 's1', userId, projectId: 'proj1', projectDir: mocks.projectDir };
    return { entry: session, project: { id: 'proj1', userId } };
  });
  mocks.runBuildTurn.mockReset();
  mocks.runBuildTurn.mockImplementation(async (_prompt: string, s: any) => {
    s.lastBuildOutcome = { status: 'completed', filesCreated: ['index.html'] };
  });
});

function build(body: Record<string, unknown>, key = 'dash-key') {
  return invokeJson(app, 'POST', '/api/agent/build', {
    headers: { authorization: `Bearer ${key}` },
    body: { prompt: 'Build a landing page', ...body },
  });
}

describe('agent build handoff', () => {
  it('builds on the dashboard key owner\'s account, ignoring a caller-chosen userId', async () => {
    const res = await build({ userId: 'someone-else' });

    expect(res.status).toBe(200);
    expect(mocks.createSession.mock.calls[0][0].userId).toBe('key-owner');
  });

  it('returns a working preview link, workspace and source for the owner', async () => {
    const res = await build({});

    const json = res.json as any;
    const url = new URL(json.previewUrl);
    expect(url.origin).toBe('https://p-proj1.codebase.tools');
    expect(verifyPreviewToken('proj1', url.searchParams.get('pt'))).toBe(true);
    expect(json.previewExpiresAt).toBeGreaterThan(Date.now());
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
    expect(json.sourceUrl).toMatch(/\/api\/agent\/projects\/proj1\/export$/);
    expect(json.status).toBe('completed');
    expect(json.failure).toBeNull();
    // Legacy fields stay for existing integrations.
    expect(json.url).toMatch(/\/preview\/proj1\/$/);
    expect(json.downloadUrl).toBe(json.sourceUrl);
  });

  it('withholds the preview token from a dashboard key without builds:read', async () => {
    mocks.convexQuery.mockResolvedValue({ userId: 'key-owner', scopes: ['builds:write'] });
    const res = await build({});

    const json = res.json as any;
    expect(json.previewUrl).toBeNull();
    expect(json.workspaceUrl).toBe('https://codebase.design/workspace/proj1');
  });

  it('reports a readable failure when the build did not succeed', async () => {
    mocks.runBuildTurn.mockImplementation(async (_prompt: string, s: any) => {
      s.lastBuildOutcome = { status: 'cancelled', reason: 'build-timeout', filesCreated: [] };
    });
    const res = await build({});

    const json = res.json as any;
    expect(json.status).toBe('cancelled');
    expect(json.failure).toMatchObject({ code: 'build-timeout', retryable: true });
  });

  it('keeps the dev-mode unkeyed path off the owner account and mints nothing', async () => {
    const res = await invokeJson(app, 'POST', '/api/agent/build', { body: { prompt: 'Build it', userId: 'u9' } });

    const json = res.json as any;
    expect(mocks.createSession.mock.calls[0][0].userId).toBe('u9');
    expect(json.previewUrl).toBeNull();
    expect(json.workspaceUrl).toBeNull();
  });
});
