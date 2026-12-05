import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';

const mocks = vi.hoisted(() => ({
  session: null as any,
  persistSession: vi.fn(),
  enqueueBuild: vi.fn(),
  getBuildQueueStats: vi.fn(),
  summarizeBuildQueueStatus: vi.fn((counts: any) => ({
    position: Math.max(1, Number(counts?.waiting || 0)),
    buildsAhead: Math.max(0, Number(counts?.waiting || 0) - 1),
    queueDepth: Math.max(1, Number(counts?.waiting || 0)),
    estimatedWaitSeconds: 120,
    message: 'Build queued — position 1 of 1; estimated wait ~2 min.',
  })),
  resolveScaffoldFromQA: vi.fn(() => ({ scaffoldId: 'scaffold-react', reason: 'framework mention' })),
  // Game routing runs first and reads the ORIGINAL prompt; null means "not a
  // game", which is the path this suite exercises.
  resolveGameScaffoldFromPrompt: vi.fn(() => null),
  glueBuildSummary: vi.fn(),
  isGlueAvailable: vi.fn(() => false),
  writeAgentsMd: vi.fn(),
  planNeedsBackend: vi.fn(() => false),
  detectBackendNeeds: vi.fn(() => false),
  isBackendProvisioningAvailable: vi.fn(() => true),
  provisionBackend: vi.fn(),
}));

vi.mock('../agent/sessionManager.js', () => ({
  getSession: vi.fn(() => mocks.session),
  persistSession: mocks.persistSession,
}));

vi.mock('../lib/buildQueue.js', () => ({
  BuildQueueAdmissionError: class extends Error {},
  checkBuildAdmission: vi.fn(async () => ({ allowed: true })),
  enqueueBuild: mocks.enqueueBuild,
  getBuildQueueStats: mocks.getBuildQueueStats,
  summarizeBuildQueueStatus: mocks.summarizeBuildQueueStatus,
}));

vi.mock('../services/scaffoldResolver.js', () => ({
  resolveScaffoldFromQA: mocks.resolveScaffoldFromQA,
  resolveGameScaffoldFromPrompt: mocks.resolveGameScaffoldFromPrompt,
}));

vi.mock('../glue/glueClient.js', () => ({
  glueRevisePlan: vi.fn(),
  glueBuildSummary: mocks.glueBuildSummary,
  isGlueAvailable: mocks.isGlueAvailable,
}));

vi.mock('../ws/agentsmd.js', () => ({
  writeAgentsMd: mocks.writeAgentsMd,
}));

vi.mock('../lib/trailbaseOrchestrator.js', () => ({
  planNeedsBackend: mocks.planNeedsBackend,
  detectBackendNeeds: mocks.detectBackendNeeds,
  isBackendProvisioningAvailable: mocks.isBackendProvisioningAvailable,
  provisionBackend: mocks.provisionBackend,
}));

vi.mock('../lib/env.js', () => ({
  env: {},
  flag: vi.fn(() => false),
}));

import {
  handleApprovePlan,
  handleImportPlan,
  normalizeImportedPlanMarkdown,
  startBuildFromQA,
  summarizeImportedPlanPrompt,
} from '../ws/planHandlers.js';

describe('imported plan handling', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), 'codebase-plan-import-'));
    vi.clearAllMocks();
    mocks.planNeedsBackend.mockReturnValue(false);
    mocks.detectBackendNeeds.mockReturnValue(false);
    mocks.isBackendProvisioningAvailable.mockReturnValue(true);
    mocks.getBuildQueueStats.mockResolvedValue({ active: 0, waiting: 1, delayed: 0, completed: 0, failed: 0 });
    mocks.session = {
      sessionId: 'session-1',
      userId: 'user-1',
      projectId: 'project-1',
      projectDir,
      state: 'waiting_answer',
      originalPrompt: 'old prompt',
      qaHistory: [{ questionId: 'q1', questionText: 'Framework?', answer: 'React' }],
      questionHistory: [{ questionNumber: 1 }],
      questionCount: 1,
      lastQuestion: { id: 'q1' },
      model: 'test-model',
    };
  });

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true });
  });

  it('normalizes markdown without changing the plan content shape', () => {
    expect(normalizeImportedPlanMarkdown('\r\n# Plan\r\nUse React.\r\n')).toBe('# Plan\nUse React.\n');
    expect(summarizeImportedPlanPrompt('# My Project\n\nDetails')).toBe('Build from uploaded plan: My Project');
  });

  it('rejects an empty imported plan', () => {
    expect(() => normalizeImportedPlanMarkdown('   \n')).toThrow('Paste a Markdown plan');
  });

  it('writes plan.md, clears Q&A state, and starts the build immediately', async () => {
    const ws = { readyState: 1, send: vi.fn() };
    const markdown = '# Project Overview\n\nUse Svelte 5, Vite 6, and TypeScript.';

    await handleImportPlan(ws as any, { markdown, startImmediately: true }, 'session-1');

    expect(mocks.session.currentPlan).toBe(`${markdown}\n`);
    expect(mocks.session.originalPrompt).toBe('Build from uploaded plan: Project Overview');
    expect(mocks.session.qaHistory).toEqual([]);
    expect(mocks.session.questionHistory).toEqual([]);
    expect(mocks.session.lastQuestion).toBeNull();
    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');
    await expect(readFile(path.join(projectDir, 'plan.md'), 'utf-8')).resolves.toBe(`${markdown}\n`);

    const sentTypes = (ws.send as any).mock.calls.map((call: [string]) => JSON.parse(call[0]).type);
    expect(sentTypes).toContain('plan-imported');
    expect(sentTypes).toContain('task-confirmed');
    expect(sentTypes).toContain('progress');
    expect(sentTypes).toContain('assistant-summary');

    const progressMessages = (ws.send as any).mock.calls
      .map((call: [string]) => JSON.parse(call[0]))
      .filter((message: { type: string }) => message.type === 'progress')
      .map((message: { message: string }) => message.message);
    expect(progressMessages).toContain('Building from uploaded plan.md...');
    expect(progressMessages).toContain('Build queued — position 1 of 1; estimated wait ~2 min.');
    const queuedProgress = (ws.send as any).mock.calls
      .map((call: [string]) => JSON.parse(call[0]))
      .find((message: { type: string; data?: string }) => message.type === 'progress' && message.data === 'Build queued');
    expect(queuedProgress).toMatchObject({
      position: 1,
      queueDepth: 1,
      estimatedWaitSeconds: 120,
    });

    expect(mocks.resolveScaffoldFromQA).toHaveBeenCalled();
    expect(mocks.resolveScaffoldFromQA.mock.calls[0][0]).toContain('Svelte 5');
    expect(mocks.enqueueBuild).toHaveBeenCalledWith(
      'session-1',
      expect.stringContaining('Follow the approved plan exactly'),
      { userId: 'user-1', trafficClass: 'organic' },
    );
  });

  it('can import a plan without starting when explicitly requested', async () => {
    const ws = { readyState: 1, send: vi.fn() };

    await handleImportPlan(ws as any, { markdown: '# Plan\nShip it.', startImmediately: false }, 'session-1');

    expect(mocks.enqueueBuild).not.toHaveBeenCalled();
    const messages = (ws.send as any).mock.calls.map((call: [string]) => JSON.parse(call[0]));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      type: 'plan-imported',
      markdown: '# Plan\nShip it.\n',
      startImmediately: false,
    });
  });

  it('ignores a duplicate plan approval immediately after completion', async () => {
    const ws = { readyState: 1, send: vi.fn() };
    mocks.session.currentPlan = '# Plan\nBuild it.';
    mocks.session.state = 'idle';
    mocks.session.lastBuildOutcome = {
      status: 'completed',
      finishedAt: Date.now() - 250,
    };

    await handleApprovePlan(ws as any, 'session-1');

    expect(mocks.enqueueBuild).not.toHaveBeenCalled();
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('does not approve or enqueue a cancelled pre-build pipeline', async () => {
    const ws = { readyState: 1, send: vi.fn() };
    mocks.session.currentPlan = '# Plan\nBuild it.';
    mocks.session.state = 'idle';
    mocks.session.pipelineCancelledAt = Date.now();

    await handleApprovePlan(ws as any, 'session-1');

    expect(mocks.enqueueBuild).not.toHaveBeenCalled();
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('skips backend provisioning immediately when the control plane is unavailable', async () => {
    const ws = { readyState: 1, send: vi.fn() };
    mocks.session.currentPlan = '# Backend Requirements\n- CRUD collections: tickets';
    mocks.planNeedsBackend.mockReturnValue(true);
    mocks.isBackendProvisioningAvailable.mockReturnValue(false);

    await startBuildFromQA(ws as any, mocks.session, 'session-1', null);

    expect(mocks.provisionBackend).not.toHaveBeenCalled();
    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
    const messages = (ws.send as any).mock.calls.map((call: [string]) => JSON.parse(call[0]));
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'progress',
      data: 'Backend skipped',
    }));
  });

  it('does not call the summary model for a direct initial build', async () => {
    const ws = { readyState: 1, send: vi.fn() };
    mocks.session.currentPlan = null;
    mocks.session.scaffoldId = 'scaffold-react';
    mocks.session.qaHistory = [];
    mocks.session.originalPrompt = 'Build a launch dashboard with a working add form.';
    mocks.isGlueAvailable.mockReturnValue(true);

    await startBuildFromQA(ws as any, mocks.session, 'session-1', null, {
      generateAssistantSummary: false,
    });

    expect(mocks.glueBuildSummary).not.toHaveBeenCalled();
    expect(mocks.enqueueBuild).toHaveBeenCalledTimes(1);
    const messages = (ws.send as any).mock.calls.map((call: [string]) => JSON.parse(call[0]));
    expect(messages).toContainEqual(expect.objectContaining({
      type: 'assistant-summary',
      keyFeatures: [],
    }));
  });
});
