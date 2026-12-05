/**
 * A follow-up's pre-flight (intent, chat ack, AGENTS.md, project read) used
 * to run as four awaited steps, so a slow Glue ack held the build back. The
 * ack is a courtesy: it must never delay the enqueue, and a non-build
 * intent must never produce one.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

const mocks = vi.hoisted(() => ({
  session: null as any,
  classifyIntent: vi.fn(async () => 'build'),
  followUpAck: vi.fn(async () => 'On it.'),
  answerQuestion: vi.fn(async () => 'It keeps everything in localStorage.'),
  writeAgentsMd: vi.fn(async () => {}),
  enqueueBuild: vi.fn(async () => ({ id: 'job-1' })),
  cancelBuildJobs: vi.fn(async () => ({ removed: 1, active: false })),
}));

vi.mock('../agent/sessionManager.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSession: () => mocks.session,
  restoreSession: async () => null,
  persistSession: vi.fn(async () => {}),
  touchSession: () => {},
}));
vi.mock('../glue/glueClient.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isGlueAvailable: () => true,
  glueClassifyIntent: mocks.classifyIntent,
  glueFollowUpAck: mocks.followUpAck,
  glueAnswerQuestion: mocks.answerQuestion,
}));
vi.mock('../ws/agentsmd.js', () => ({ writeAgentsMd: mocks.writeAgentsMd }));
vi.mock('../lib/buildQueue.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  enqueueBuild: mocks.enqueueBuild,
  cancelBuildJobs: mocks.cancelBuildJobs,
  getBuildQueueStats: async () => ({ active: 0, waiting: 0, delayed: 0 }),
  hasQueuedBuildForSession: async () => false,
}));
vi.mock('../ws/buildQueueUpdates.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  watchQueuedBuildPosition: vi.fn(),
}));

import { attachWsHandler } from '../ws/handler.js';
import { resetBuckets } from '../middleware/rateLimit.js';

let server: http.Server;
let port: number;
let projectDir: string;
let sessionCounter = 0;

beforeAll(async () => {
  server = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  attachWsHandler(wss);
  server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(async () => {
  resetBuckets();
  vi.clearAllMocks();
  mocks.classifyIntent.mockResolvedValue('build');
  mocks.followUpAck.mockResolvedValue('On it.');
  mocks.enqueueBuild.mockResolvedValue({ id: 'job-1' });
  mocks.cancelBuildJobs.mockResolvedValue({ removed: 1, active: false });
  projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'follow-up-preflight-'));
  await fs.mkdir(path.join(projectDir, 'src'));
  await fs.writeFile(path.join(projectDir, 'index.html'), '<h1>Hi</h1>');
  await fs.writeFile(path.join(projectDir, 'src', 'main.js'), 'console.log(1);');
  sessionCounter += 1;
  mocks.session = {
    sessionId: `follow-up-${sessionCounter}`,
    projectId: 'p1',
    projectDir,
    state: 'idle',
    model: 'm',
    appName: 'Hi App',
    originalPrompt: 'a greeting page',
    buildCompleted: true,
    qaHistory: [],
    followUpHistory: [],
    chatHistory: [],
    wsClients: new Set(),
    wsClientsMeta: new Map(),
  };
});

afterEach(async () => {
  await fs.rm(projectDir, { recursive: true, force: true });
});

type Msg = Record<string, any>;

async function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?session=${mocks.session.sessionId}&userId=anon_tester`);
  const messages: Msg[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (raw) => {
    messages.push(JSON.parse(raw.toString()));
    for (const check of waiters.splice(0)) check();
  });
  const waitFor = (predicate: (messages: Msg[]) => boolean, timeoutMs = 5_000) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting; saw ${JSON.stringify(messages.map((m) => m.type))}`)), timeoutMs);
    const check = () => {
      if (!predicate(messages)) { waiters.push(check); return; }
      clearTimeout(timer);
      resolve();
    };
    check();
  });
  await waitFor((m) => m.some((x) => x.type === 'ready'));
  return {
    messages,
    waitFor,
    send: (message: Msg) => ws.send(JSON.stringify(message)),
    close: () => ws.close(),
  };
}

const typeIndex = (messages: Msg[], type: string) => messages.findIndex((m) => m.type === type);

describe('follow-up pre-flight', () => {
  it('removes a queued follow-up on Stop and accepts the next retry', async () => {
    const client = await connect();
    try {
      client.send({ type: 'message', message: 'make the header blue' });
      await client.waitFor((m) => m.some((x) => x.type === 'progress' && x.data === 'Build starting'));
      client.send({ type: 'stop' });
      await client.waitFor((m) => m.some((x) => x.type === 'stopped'));
      expect(mocks.cancelBuildJobs).toHaveBeenCalledWith(mocks.session.sessionId);
      expect(mocks.session).toMatchObject({ state: 'idle', buildQueued: false, buildCompleted: true,
        lastBuildOutcome: { status: 'cancelled' } });
      client.send({ type: 'message', message: 'make the header blue' });
      await client.waitFor((m) => m.filter((x) => x.type === 'follow-up-build-started').length === 2);
      expect(mocks.enqueueBuild).toHaveBeenCalledTimes(2);
    } finally { client.close(); }
  });

  it('does not let an early retry revive an admission still unwinding after Stop', async () => {
    let release!: (job: any) => void;
    mocks.enqueueBuild.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    mocks.cancelBuildJobs.mockResolvedValue({ removed: 0, active: false });
    const remove = vi.fn().mockResolvedValue(undefined);
    const client = await connect();
    try {
      client.send({ type: 'message', message: 'make the header blue' });
      await client.waitFor((m) => m.some((x) => x.type === 'follow-up-build-started'));
      client.send({ type: 'stop' });
      await client.waitFor((m) => m.some((x) => x.type === 'stopped'));
      client.send({ type: 'message', message: 'make the header blue' });
      await client.waitFor((m) => m.some((x) => String(x.message).includes('Build is stopping')));
      expect(mocks.session.pipelineCancelledAt).toBeTruthy();
      expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
      release({ id: 'late-job', remove });
      await vi.waitFor(() => expect(mocks.session.pendingPipelineAt).toBeNull());
      expect(remove).toHaveBeenCalledOnce();
      client.send({ type: 'message', message: 'make the header blue' });
      await client.waitFor((m) => m.filter((x) => x.type === 'follow-up-build-started').length === 2);
      expect(mocks.enqueueBuild).toHaveBeenCalledTimes(2);
    } finally { release?.({ id: 'late-job', remove }); client.close(); }
  });

  it('settles duplicate admission and allows a subsequent retry instead of leaving a phantom build', async () => {
    mocks.enqueueBuild.mockRejectedValueOnce(Object.assign(new Error('This request just finished.'), {
      code: 'recent_build_completed', retryAfterSeconds: 30,
    }));
    const client = await connect();
    client.send({ type: 'message', message: 'make the header blue' });
    await client.waitFor((m) => m.some((x) => x.type === 'error' && x.reason === 'recent_build_completed'));
    expect(mocks.session.state).toBe('idle');
    expect(mocks.session.buildQueued).toBe(false);
    expect(client.messages.some((m) => m.data === 'Build starting')).toBe(false);
    client.close();

    const restored = await connect();
    expect(mocks.session.state).toBe('idle');
    restored.send({ type: 'message', message: 'make the header blue' });
    await restored.waitFor((m) => m.some((x) => x.type === 'progress' && x.data === 'Build starting'));
    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(2);
    expect(restored.messages.some((m) => m.message?.includes('already in progress'))).toBe(false);
    restored.close();
  });

  it('queues the build while the chat ack is still pending', async () => {
    let releaseAck!: (title: string) => void;
    mocks.followUpAck.mockImplementation(() => new Promise<string>((resolve) => { releaseAck = resolve; }));
    const client = await connect();

    client.send({ type: 'message', message: 'make the header blue' });
    await client.waitFor((m) => m.some((x) => x.type === 'follow-up-build-started'));

    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
    expect(mocks.enqueueBuild.mock.calls[0][1]).toContain('console.log(1);');
    expect(client.messages.filter((m) => m.type === 'assistant-message')).toEqual([]);

    releaseAck('Making the header blue now.');
    await client.waitFor((m) => m.some((x) => x.type === 'assistant-message' && x.content === 'Making the header blue now.'));
    client.close();
  });

  it('sends a prompt ack before the timeline card and names the card after it', async () => {
    const client = await connect();

    client.send({ type: 'message', message: 'make the header blue' });
    await client.waitFor((m) => m.some((x) => x.type === 'follow-up-build-started'));

    const ackAt = typeIndex(client.messages, 'assistant-message');
    const startedAt = typeIndex(client.messages, 'follow-up-build-started');
    expect(ackAt).toBeGreaterThanOrEqual(0);
    expect(ackAt).toBeLessThan(startedAt);
    expect(client.messages[startedAt].title).toBe('On it.');
    client.close();
  });

  it('never asks for an ack when the message is a question', async () => {
    mocks.classifyIntent.mockResolvedValue('question');
    const client = await connect();

    client.send({ type: 'message', message: 'where is the data stored?' });
    await client.waitFor((m) => m.some((x) => x.type === 'done'));

    expect(mocks.followUpAck).not.toHaveBeenCalled();
    expect(mocks.enqueueBuild).not.toHaveBeenCalled();
    expect(client.messages.find((m) => m.type === 'chat-response')?.text).toBe('It keeps everything in localStorage.');
    client.close();
  });
});
