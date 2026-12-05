import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mockCreateSession = vi.fn();
const mockGetSession = vi.fn();

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, res: any, next: any) => {
    if (req.headers['x-api-key'] !== 'good-key') {
      return res.status(401).json({ error: 'API key required' });
    }
    req.userId = 'api-user';
    req.apiKey = { scopes: ['projects:write'] };
    next();
  },
}));

vi.mock('../agent/sessionManager.js', () => ({
  createSession: (...args: any[]) => mockCreateSession(...args),
  getSession: (...args: any[]) => mockGetSession(...args),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import projectsRoutes from '../routes/v1/projects.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
import { invokeJson } from './helpers/expressHarness.js';

let app: express.Express;

beforeAll(() => {
  app = express();
  app.use(projectsRoutes);
});

beforeEach(() => {
  mockCreateSession.mockReset();
  mockGetSession.mockReset();
});

describe('v1 projects create endpoint', () => {
  it('creates a project shell without starting a build', async () => {
    mockCreateSession.mockImplementation(async ({ sessionId, modelId }: any) => ({
      entry: {
        sessionId,
        projectId: 'proj-1',
        model: modelId,
      },
      project: {
        id: 'proj-1',
        uuid: 'uuid-1',
        name: 'build-a-counter-app',
        displayName: 'build-a-counter-app-proj-1',
        visibility: 'private',
        createdAt: '2026-05-19T12:00:00.000Z',
      },
    }));

    const res = await invokeJson(app, 'POST', '/api/v1/projects', {
      headers: { 'x-api-key': 'good-key' },
      body: {
        prompt: 'Build a counter app',
        model: 'gpt-test',
      },
    });

    expect(res.status).toBe(201);
    expect(mockCreateSession).toHaveBeenCalledTimes(1);
    expect(mockCreateSession.mock.calls[0]?.[0]).toMatchObject({
      userId: 'api-user',
      modelId: 'gpt-test',
      prompt: 'Build a counter app',
    });
    expect(typeof mockCreateSession.mock.calls[0]?.[0]?.sessionId).toBe('string');
    expect(res.json).toEqual({
      sessionId: mockCreateSession.mock.calls[0]?.[0]?.sessionId,
      projectId: 'proj-1',
      status: 'created',
      model: 'gpt-test',
      workspaceUrl: expect.stringMatching(/\/workspace\/proj-1$/),
      sourceUrl: expect.stringMatching(/\/api\/v1\/projects\/proj-1\/export$/),
      project: {
        id: 'proj-1',
        uuid: 'uuid-1',
        name: 'build-a-counter-app',
        displayName: 'build-a-counter-app-proj-1',
        visibility: 'private',
        createdAt: '2026-05-19T12:00:00.000Z',
      },
    });
  });

  it('rejects missing prompts', async () => {
    const res = await invokeJson(app, 'POST', '/api/v1/projects', {
      headers: { 'x-api-key': 'good-key' },
      body: {},
    });

    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: 'prompt is required' });
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('documents POST /api/v1/projects in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const operation = spec.paths['/api/v1/projects']?.post;

    expect(operation).toBeTruthy();
    expect(operation.summary).toBe('Create a project shell');
    expect(operation.requestBody.required).toBe(true);
    expect(operation.requestBody.content['application/json'].schema.required).toEqual(['prompt']);
  });
});
