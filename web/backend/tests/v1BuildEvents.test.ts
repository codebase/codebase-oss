import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mockGetSession = vi.fn();

vi.mock('../agent/sessionManager.js', () => ({
  createSession: vi.fn(),
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: vi.fn(),
  switchModel: vi.fn(),
  sessions: new Map(),
}));

vi.mock('../agent/nativeStreamProcessor.js', () => ({
  runBuildTurn: vi.fn(),
  stopBuild: vi.fn(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../providers/registry.js', () => ({
  DEFAULT_MODEL: 'gpt-test',
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: () => null }) }),
}));

process.env.GATEWAY_API_KEY = 'unit-test-gateway-key';

import buildsRoutes from '../routes/v1/builds.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';
// @ts-expect-error JS module without types
import { clearBuildEvents, recordBuildEvent } from '../agent/buildEventSink.js';

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(buildsRoutes);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

beforeEach(() => {
  clearBuildEvents('sess-1');
  mockGetSession.mockReset();
  mockGetSession.mockReturnValue({
    sessionId: 'sess-1',
    userId: 'admin',
    projectId: 'proj-1',
    model: 'gpt-test',
    isGenerating: true,
    buildProgress: { filesCreated: ['src/App.tsx'] },
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function readSse(path: string): Promise<{ status: number; body: string; headers: Headers }> {
  const controller = new AbortController();
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { 'X-API-Key': 'unit-test-gateway-key' },
    signal: controller.signal,
  });
  const reader = res.body!.getReader();
  let body = '';
  // A single SSE event can arrive in several TCP chunks. Keep reading until
  // the complete snapshot event has arrived instead of assuming two reads.
  for (let i = 0; i < 10; i += 1) {
    const chunk = await reader.read();
    if (chunk.done) break;
    body += new TextDecoder().decode(chunk.value);
    const snapshotStart = body.indexOf('event: snapshot');
    if (snapshotStart >= 0 && body.indexOf('\n\n', snapshotStart) >= 0) break;
  }
  controller.abort();
  return { status: res.status, body, headers: res.headers };
}

describe('v1 build event SSE endpoint', () => {
  it('replays buffered events and emits a build snapshot over SSE', async () => {
    recordBuildEvent('sess-1', 'progress', { message: 'Scaffolding' });

    const res = await readSse('/api/v1/builds/sess-1/events');

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.body).toContain('event: progress');
    expect(res.body).toContain('"message":"Scaffolding"');
    expect(res.body).toContain('event: snapshot');
    expect(res.body).toContain('"filesCreated":["src/App.tsx"]');
  });

  it('returns 404 for missing sessions', async () => {
    mockGetSession.mockReturnValue(null);
    const res = await fetch(`${baseUrl}/api/v1/builds/missing/events`, {
      headers: { 'X-API-Key': 'unit-test-gateway-key' },
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Session not found' });
  });

  it('documents GET /api/v1/builds/{sessionId}/events in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const operation = spec.paths['/api/v1/builds/{sessionId}/events']?.get;
    expect(operation.summary).toBe('Stream build events');
    expect(operation.responses['200'].content['text/event-stream'].schema.type).toBe('string');
  });
});
