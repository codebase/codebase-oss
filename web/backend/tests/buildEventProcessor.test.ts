import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

describe('buildEventProcessor security events', () => {
  let tempDir: string | null = null;

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('retains tool identity for narration without changing detailed progress events', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');
    async function* fakeLoop() {
      yield { type: AgentEvent.TOOL_CALLS_START, calls: [
        { id: 'read', name: 'read_file', args: { path: 'src/player.js' } },
        { id: 'edit', name: 'edit_file', args: { path: 'src/player.js', new_string: 'jump()' } },
      ] };
      yield { type: AgentEvent.TOOL_EXECUTING, callId: 'read', name: 'read_file' };
      yield { type: AgentEvent.TOOL_EXECUTING, callId: 'edit', name: 'edit_file' };
    }
    const actionLog: any[] = [];
    const sent: Array<{ type: string; payload: any }> = [];
    await processAgentEvents(fakeLoop(), {
      session: { sessionId: 'narration-tools', abortController: new AbortController() },
      sendAll: (type: string, payload: any) => sent.push({ type, payload }),
      actionLog,
    });
    expect(actionLog).toEqual([
      { toolName: 'read_file', text: 'Reading player.js' },
      { toolName: 'edit_file', text: 'Editing player.js: jump()' },
    ]);
    expect(sent.filter(event => event.type === 'progress').map(event => event.payload.message))
      .toEqual(['Reading player.js', 'Editing player.js']);
  });

  it('emits an unchanged SAST finding only once per build', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'build-events-sast-'));
    await fs.mkdir(path.join(tempDir, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(tempDir, 'src/main.js'),
      'document.querySelector("#app").innerHTML = "<h1>Hello</h1>";\n',
      'utf-8',
    );

    async function* fakeLoop() {
      yield {
        type: AgentEvent.TOOL_CALLS_START,
        calls: [{ id: 'call-1', name: 'edit_file', args: { path: 'src/main.js' } }],
      };
      yield {
        type: AgentEvent.TOOL_RESULT,
        callId: 'call-1',
        name: 'edit_file',
        success: true,
        output: 'Edited src/main.js',
      };
      yield {
        type: AgentEvent.TOOL_CALLS_START,
        calls: [{ id: 'call-2', name: 'edit_file', args: { path: 'src/main.js' } }],
      };
      yield {
        type: AgentEvent.TOOL_RESULT,
        callId: 'call-2',
        name: 'edit_file',
        success: true,
        output: 'Edited src/main.js again',
      };
      yield { type: AgentEvent.DONE, reason: 'done' };
    }

    const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const session: any = {
        sessionId: 'session-sast-dedupe',
        projectId: 'project-sast-dedupe',
        scaffoldId: 'scaffold-vanilla',
        projectDir: tempDir,
        abortController: new AbortController(),
        _buildToolCallCount: 0,
      };
    await processAgentEvents(fakeLoop(), {
      session,
      sendAll: (type: string, payload: Record<string, unknown>) => sent.push({ type, payload }),
      actionLog: [],
    });

    const securityEvents = sent.filter(event => event.type === 'security-critical' || event.type === 'security-warning');
    expect(securityEvents).toHaveLength(1);
    expect(securityEvents[0]?.payload).toMatchObject({
      file: 'src/main.js',
      rule: 'inner-html-assignment',
    });
    expect(session._buildToolCallCount).toBe(2);
    expect(sent.filter(event => event.type === 'file-created')).toHaveLength(2);
    expect(sent.filter(event => event.type === 'file-created')[0]?.payload).toMatchObject({
      fileName: 'src/main.js',
      projectId: 'project-sast-dedupe',
      scaffoldId: 'scaffold-vanilla',
    });
  });

  it('announces the first root write of a static build once, after the helper files', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'build-events-static-root-'));
    await fs.mkdir(path.join(tempDir, 'src/pages'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'src/dates.js'), 'export const today = () => new Date();\n');
    await fs.writeFile(path.join(tempDir, 'src/pages/home.js'), 'export function render() {}\n');
    await fs.writeFile(path.join(tempDir, 'index.html'), '<!doctype html><title>Habits</title>\n');

    const write = (id: string, filePath: string) => [
      { type: AgentEvent.TOOL_CALLS_START, calls: [{ id, name: 'write_file', args: { path: filePath, content: 'x' } }] },
      { type: AgentEvent.TOOL_RESULT, callId: id, name: 'write_file', success: true, output: `Created ${filePath}` },
    ];
    async function* fakeLoop() {
      yield* write('w1', 'src/dates.js');
      yield* write('w2', 'src/pages/home.js');
      yield* write('w3', 'index.html');
      yield { type: AgentEvent.DONE, reason: 'done' };
    }

    const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
    await processAgentEvents(fakeLoop(), {
      session: {
        sessionId: 'session-static-root',
        projectId: 'project-static-root',
        scaffoldId: 'scaffold-vanilla',
        projectType: 'static',
        buildStartedAt: Date.now() - 90_000,
        projectDir: tempDir,
        abortController: new AbortController(),
        _buildToolCallCount: 0,
      },
      sendAll: (type: string, payload: Record<string, unknown>) => sent.push({ type, payload }),
      actionLog: [],
    });

    const types = sent.map((e) => e.type);
    const started = sent.filter((e) => e.type === 'preview-content-started');
    expect(started).toHaveLength(1);
    expect(started[0].payload).toMatchObject({ projectId: 'project-static-root', filePath: 'src/pages/home.js' });
    expect(started[0].payload.sinceBuildStartMs as number).toBeGreaterThanOrEqual(90_000);
    // The signal follows the file event that carries the new root content.
    const homeCreated = sent.findIndex((e) => e.type === 'file-created' && e.payload.fileName === 'src/pages/home.js');
    expect(types.indexOf('preview-content-started')).toBe(homeCreated + 1);
  });

  it('never announces static content for a dev-server preview', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'build-events-vite-root-'));
    await fs.writeFile(path.join(tempDir, 'index.html'), '<!doctype html>\n');
    async function* fakeLoop() {
      yield { type: AgentEvent.TOOL_CALLS_START, calls: [{ id: 'w1', name: 'write_file', args: { path: 'index.html', content: 'x' } }] };
      yield { type: AgentEvent.TOOL_RESULT, callId: 'w1', name: 'write_file', success: true, output: 'Created index.html' };
      yield { type: AgentEvent.DONE, reason: 'done' };
    }
    const sent: Array<{ type: string }> = [];
    await processAgentEvents(fakeLoop(), {
      session: {
        sessionId: 's', projectId: 'p', scaffoldId: 'scaffold-react', projectType: 'built-frontend',
        projectDir: tempDir, abortController: new AbortController(), _buildToolCallCount: 0,
      },
      sendAll: (type: string) => sent.push({ type }),
      actionLog: [],
    });
    expect(sent.some((e) => e.type === 'preview-content-started')).toBe(false);
  });

  it('tracks only multi-edit files listed as committed, not rolled-back result paths', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'build-events-multi-edit-'));
    await fs.mkdir(path.join(tempDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'src/committed.js'), 'export const committed = true;\n');
    await fs.writeFile(path.join(tempDir, 'src/rolled-back.js'), 'export const original = true;\n');

    async function* fakeLoop() {
      yield {
        type: AgentEvent.TOOL_CALLS_START,
        calls: [{
          id: 'call-multi',
          name: 'multi_edit',
          args: {
            edits: [
              { path: 'src/committed.js', old_text: 'false', new_text: 'true' },
              { path: 'src/rolled-back.js', old_text: 'missing', new_text: 'replacement' },
            ],
          },
        }],
      };
      yield {
        type: AgentEvent.TOOL_RESULT,
        callId: 'call-multi',
        name: 'multi_edit',
        success: true,
        output: [
          '## multi_edit results: 1 ok, 1 failed, 0 skipped, 2 total',
          'Files modified: src/committed.js',
          '[OK] edit[0] src/committed.js: Replaced 1 line(s) with 1 line(s)',
          '[FAIL] edit[1] src/rolled-back.js: old_text not found',
        ].join('\n'),
      };
      yield { type: AgentEvent.DONE, reason: 'done' };
    }

    const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const result = await processAgentEvents(fakeLoop(), {
      session: {
        sessionId: 'session-multi-edit',
        projectId: 'project-multi-edit',
        scaffoldId: 'scaffold-vanilla',
        projectDir: tempDir,
        abortController: new AbortController(),
        _buildToolCallCount: 0,
      },
      sendAll: (type: string, payload: Record<string, unknown>) => sent.push({ type, payload }),
      actionLog: [],
    });

    expect(result.fileCount).toBe(1);
    expect(sent.filter((event) => event.type === 'file-created')).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({ fileName: 'src/committed.js' }),
      }),
    ]);
  });
});

describe('buildEventProcessor progress labels', () => {
  async function* firstTurnOnlyLoop(AgentEvent: { TURN_START: string; DONE: string }) {
    yield { type: AgentEvent.TURN_START, turn: 0 };
    yield { type: AgentEvent.DONE, reason: 'complete' };
  }

  function progressSession() {
    return {
      sessionId: 'session-progress-label',
      projectId: 'project-progress-label',
      abortController: new AbortController(),
      buildProgress: {
        turn: 0,
        lastStep: 'Self-healing repair attempt 1/3',
      },
    };
  }

  it('emits the neutral placeholder for the primary loop', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');
    const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const session = progressSession();

    await processAgentEvents(firstTurnOnlyLoop(AgentEvent), {
      session,
      sendAll: (type: string, payload: Record<string, unknown>) => sent.push({ type, payload }),
      actionLog: [],
    });

    expect(sent).toContainEqual({
      type: 'progress',
      payload: { message: 'Getting started...', data: 'Getting started...' },
    });
    expect(session.buildProgress.lastStep).toBe('Getting started...');
  });

  it('preserves an announced validation or repair label for continuation loops', async () => {
    const { processAgentEvents } = await import('../agent/buildEventProcessor.js');
    const { AgentEvent } = await import('../agent/agentLoop.js');
    const sent: Array<{ type: string; payload: Record<string, unknown> }> = [];
    const session = progressSession();

    await processAgentEvents(firstTurnOnlyLoop(AgentEvent), {
      session,
      sendAll: (type: string, payload: Record<string, unknown>) => sent.push({ type, payload }),
      actionLog: [],
      emitTurnStartPlaceholder: false,
    });

    expect(sent.filter(event => event.type === 'progress')).toEqual([]);
    expect(session.buildProgress).toMatchObject({
      turn: 1,
      lastStep: 'Self-healing repair attempt 1/3',
    });
  });
});
