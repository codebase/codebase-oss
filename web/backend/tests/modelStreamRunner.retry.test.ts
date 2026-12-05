import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// @ts-expect-error - plain JS module
import {
  activeToolDecision,
  captureCatastrophicallyDamagedTrackedFiles,
  captureProjectWorktreeState,
  captureCancellationRollbackBaseline,
  findResolvedCatastrophicDamage,
  findProjectWorktreeChanges,
  createZeroToolRecoveryGovernor,
  selectBuildTurnTools,
  selectZeroToolRecoveryTools,
  createZeroToolRecoveryLoop,
  executeZeroToolRecovery,
  isRetryableZeroToolResult,
  retryZeroToolTurn,
  restoreCatastrophicallyTruncatedTrackedFiles,
  restoreCancelledProjectWorktree,
  shouldForceToolChoiceForZeroToolRetry,
  zeroToolRecoveryDirective,
  zeroToolRecoveryTarget,
} from '../agent/nativeStream/modelStreamRunner.js';
import { ConversationManager } from '../agent/conversationManager.js';
// @ts-expect-error - plain JS module
import {
  directBuildToolDecision,
} from '../services/buildWorkflowPolicy.js';

const execFileAsync = promisify(execFile);

describe('direct build tool surface', () => {
  const tools = ['read_file', 'write_file', 'propose_plan', 'task_create', 'task_update', 'task_list']
    .map((name) => ({ type: 'function', function: { name } }));

  it('removes planning bookkeeping from initial game turns', () => {
    const selected = selectBuildTurnTools(tools, {
      session: { scaffoldId: 'scaffold-game' },
      isFollowUp: false,
    });
    expect(selected.map((tool: any) => tool.function.name)).toEqual(['read_file', 'write_file']);
    expect(tools.map((tool) => tool.function.name)).toContain('propose_plan');
  });

  it('removes planning bookkeeping from direct initial builds', () => {
    for (const scaffoldId of ['scaffold-react', 'scaffold-next', 'scaffold-vanilla', 'scaffold-vanilla-minimal']) {
      const selected = selectBuildTurnTools(tools, {
        session: { scaffoldId },
        isFollowUp: false,
      });
      expect(selected.map((tool: any) => tool.function.name)).toEqual(['read_file', 'write_file']);
    }
  });

  it('keeps planning bookkeeping hidden for direct-build follow-ups', () => {
    for (const scaffoldId of ['scaffold-react', 'scaffold-next', 'scaffold-vanilla', 'scaffold-vanilla-minimal']) {
      const selected = selectBuildTurnTools(tools, {
        session: { scaffoldId },
        isFollowUp: true,
      });
      expect(selected.map((tool: any) => tool.function.name)).toEqual(['read_file', 'write_file']);
    }
  });

  it('keeps duplicate shell verification (and its execute stand-in) out of direct-build follow-ups', () => {
    const followUpTools = [
      'shell',
      'execute',
      'read_file',
      'search_files',
      'edit_file',
      'generate_image',
      'backend_query',
      'propose_plan',
    ].map((name) => ({ type: 'function', function: { name } }));

    const selected = selectBuildTurnTools(followUpTools, {
      session: { scaffoldId: 'scaffold-react' },
      isFollowUp: true,
    });
    expect(selected.map((tool: any) => tool.function.name)).toEqual([
      'read_file',
      'search_files',
      'edit_file',
      'generate_image',
      'backend_query',
    ]);
  });

  it('keeps shell and execute available during initial generation and non-direct follow-ups', () => {
    const shellTools = ['shell', 'execute', 'read_file']
      .map((name) => ({ type: 'function', function: { name } }));

    expect(selectBuildTurnTools(shellTools, {
      session: { scaffoldId: 'scaffold-react' },
      isFollowUp: false,
    })).toEqual(shellTools);
    expect(selectBuildTurnTools(shellTools, {
      session: { scaffoldId: 'scaffold-3d-arena' },
      isFollowUp: true,
    })).toBe(shellTools);
  });

  it('refuses hallucinated tools that were not exposed for the active turn', () => {
    const activeTools = ['read_file', 'edit_file', 'multi_edit']
      .map((name) => ({ type: 'function', function: { name } }));

    expect(activeToolDecision(activeTools, { name: 'edit_file' })).toBeNull();
    expect(activeToolDecision(activeTools, { name: 'shell' })).toMatchObject({
      allow: false,
      reason: 'tool-unavailable-this-turn',
    });
    expect(activeToolDecision(activeTools, { name: 'execute' })?.message)
      .toContain('not available in this turn');
  });

  it('keeps the normal tool surface for other follow-ups and initial builds', () => {
    expect(selectBuildTurnTools(tools, {
      session: { scaffoldId: 'scaffold-game' },
      isFollowUp: true,
    })).toBe(tools);
    expect(selectBuildTurnTools(tools, {
      session: { scaffoldId: 'scaffold-3d-arena' },
      isFollowUp: false,
    })).toBe(tools);
  });

  it('keeps initial game bookkeeping hidden during its bounded zero-tool recovery', () => {
    const selected = selectBuildTurnTools(tools, {
      session: { scaffoldId: 'scaffold-game' },
      isFollowUp: true,
      boundedInitialGame: true,
    });
    expect(selected.map((tool: any) => tool.function.name)).toEqual(['read_file', 'write_file']);
  });

  it('refuses hallucinated hidden bookkeeping calls during direct execution', () => {
    const context = { session: { scaffoldId: 'scaffold-next' }, isFollowUp: false };
    expect(directBuildToolDecision(context, { name: 'task_create' })).toMatchObject({
      allow: false,
      reason: 'direct-build',
    });
    expect(directBuildToolDecision(context, { name: 'write_file' })).toBeNull();
    expect(directBuildToolDecision({ ...context, isFollowUp: true }, { name: 'task_create' })).toMatchObject({
      allow: false,
      reason: 'direct-build',
    });
    expect(directBuildToolDecision({ session: { scaffoldId: 'scaffold-vanilla' } }, { name: 'task_create' })).toMatchObject({
      allow: false,
      reason: 'direct-build',
    });
    expect(directBuildToolDecision({ session: { scaffoldId: 'scaffold-3d-arena' } }, { name: 'task_create' })).toBeNull();
  });

});

describe('cancelled build source rollback', () => {
  it('restores tracked edits and removes files created during the cancelled turn', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cancel-rollback-'));
    await fs.mkdir(path.join(projectDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(projectDir, 'src', 'App.tsx'), 'export default function App() { return "before"; }\n');
    await fs.writeFile(path.join(projectDir, 'tsconfig.tsbuildinfo'), 'generated-before\n');
    await execFileAsync('git', ['init'], { cwd: projectDir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: projectDir });
    await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: projectDir });
    await execFileAsync('git', ['add', '-A'], { cwd: projectDir });
    await execFileAsync('git', ['commit', '-m', 'baseline'], { cwd: projectDir });
    await fs.writeFile(path.join(projectDir, 'tsconfig.tsbuildinfo'), 'generated-after\n');
    const baseline = await captureCancellationRollbackBaseline(projectDir);
    expect(baseline).toMatchObject({ enabled: true });

    await fs.writeFile(path.join(projectDir, 'src', 'App.tsx'), 'export default function App() { return "partial"; }\n');
    await fs.writeFile(path.join(projectDir, 'src', 'theme.ts'), 'export const theme = "dark";\n');

    await expect(restoreCancelledProjectWorktree(projectDir, baseline)).resolves.toMatchObject({
      restored: true,
      reason: 'restored',
      paths: ['src/App.tsx', 'src/theme.ts'],
    });
    await expect(fs.readFile(path.join(projectDir, 'src', 'App.tsx'), 'utf-8'))
      .resolves.toContain('before');
    await expect(fs.stat(path.join(projectDir, 'src', 'theme.ts'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readFile(path.join(projectDir, 'tsconfig.tsbuildinfo'), 'utf-8'))
      .resolves.toBe('generated-after\n');
    await expect(captureCancellationRollbackBaseline(projectDir)).resolves.toMatchObject({ enabled: true });
  });

  it('resets a commit created before a late cancellation to the captured baseline', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cancel-late-'));
    await fs.writeFile(path.join(projectDir, 'App.tsx'), 'before\n');
    await execFileAsync('git', ['init'], { cwd: projectDir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: projectDir });
    await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: projectDir });
    await execFileAsync('git', ['add', '-A'], { cwd: projectDir });
    await execFileAsync('git', ['commit', '-m', 'baseline'], { cwd: projectDir });
    const baseline = await captureCancellationRollbackBaseline(projectDir);
    const baselineHead = baseline.head;
    await fs.writeFile(path.join(projectDir, 'App.tsx'), 'partial committed output\n');
    await execFileAsync('git', ['add', '-A'], { cwd: projectDir });
    await execFileAsync('git', ['commit', '-m', 'partial'], { cwd: projectDir });

    await expect(restoreCancelledProjectWorktree(projectDir, baseline)).resolves.toMatchObject({
      restored: true,
      reason: 'restored',
      paths: ['App.tsx'],
    });
    await expect(execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: projectDir }))
      .resolves.toMatchObject({ stdout: `${baselineHead}\n` });
    await expect(fs.readFile(path.join(projectDir, 'App.tsx'), 'utf-8')).resolves.toBe('before\n');
  });

  it('fails closed instead of overwriting a dirty pre-turn source file', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cancel-dirty-'));
    await fs.writeFile(path.join(projectDir, 'App.tsx'), 'committed\n');
    await execFileAsync('git', ['init'], { cwd: projectDir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: projectDir });
    await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: projectDir });
    await execFileAsync('git', ['add', '-A'], { cwd: projectDir });
    await execFileAsync('git', ['commit', '-m', 'baseline'], { cwd: projectDir });
    await fs.writeFile(path.join(projectDir, 'App.tsx'), 'customer draft\n');
    const baseline = await captureCancellationRollbackBaseline(projectDir);
    await fs.writeFile(path.join(projectDir, 'App.tsx'), 'partial model edit\n');

    expect(baseline).toMatchObject({ enabled: false, reason: 'dirty-source-baseline' });
    await expect(restoreCancelledProjectWorktree(projectDir, baseline)).resolves.toMatchObject({
      restored: false,
      reason: 'dirty-source-baseline',
      paths: ['App.tsx'],
    });
    await expect(fs.readFile(path.join(projectDir, 'App.tsx'), 'utf-8'))
      .resolves.toBe('partial model edit\n');
  });
});

describe('zero-tool watchdog retry eligibility', () => {
  const options = { scaffoldId: 'scaffold-next' };

  it.each([
    'complete',
    'governor_repeated-output',
    'governor_too-many-nudges',
    'governor_stuck-repetition',
  ])('retries zero-file %s turns', (reason) => {
    expect(isRetryableZeroToolResult({
      fileCount: 0,
      doneEvent: { reason },
    }, options)).toBe(true);
  });

  it('does not retry aborts, file-writing turns, or hard errors', () => {
    expect(isRetryableZeroToolResult(
      { fileCount: 0, doneEvent: { reason: 'complete' } },
      { ...options, aborted: true },
    )).toBe(false);
    expect(isRetryableZeroToolResult(
      { fileCount: 1, doneEvent: { reason: 'governor_repeated-output' } },
      options,
    )).toBe(false);
    expect(isRetryableZeroToolResult(
      { fileCount: 0, doneEvent: { reason: 'error' } },
      options,
    )).toBe(false);
  });

  it('retries after scaffold preparation without requiring session metadata', () => {
    expect(isRetryableZeroToolResult(
      { fileCount: 0, doneEvent: { reason: 'complete' } },
    )).toBe(true);
  });
});

describe('zero-tool retry tool choice', () => {
  it.each(['codebase', 'codebase-qwen', 'anthropic'])(
    'forces tool choice for provider %s after a retryable empty turn',
    (provider) => {
      expect(shouldForceToolChoiceForZeroToolRetry(provider, 'complete')).toBe(true);
    },
  );

  it('forces tool choice after a retryable governor stop', () => {
    expect(shouldForceToolChoiceForZeroToolRetry('codebase-qwen', 'governor_repeated-output')).toBe(true);
    expect(shouldForceToolChoiceForZeroToolRetry('codebase-qwen', 'governor_stuck-repetition')).toBe(true);
  });

  it('does not force tool choice for unrelated terminal reasons', () => {
    expect(shouldForceToolChoiceForZeroToolRetry('anthropic', 'error')).toBe(false);
  });
});

describe('zero-tool recovery target', () => {
  it('escalates Qwen to Pro after an unusable turn', () => {
    expect(zeroToolRecoveryTarget({
      provider: 'codebase-qwen',
      model: 'q27fp8',
    })).toEqual({
      provider: 'deepseek',
      model: 'deepseek-v4-pro',
    });
  });

  it('keeps non-Qwen recovery on the selected model', () => {
    expect(zeroToolRecoveryTarget({
      provider: 'codebase',
      model: 'd4f',
    })).toEqual({
      provider: 'codebase',
      model: 'd4f',
    });
  });
});

describe('zero-tool recovery execution', () => {
  it('targets the latest user request for follow-ups instead of stale plan work', () => {
    const directive = zeroToolRecoveryDirective({ isFollowUp: true });
    expect(directive).toContain('latest user request');
    expect(directive).toContain('edit_file, multi_edit, or write_file');
    expect(directive).toContain('do not run shell commands');
    expect(directive).not.toContain('plan.md');
    expect(zeroToolRecoveryDirective()).toContain('plan.md');
  });

  it('removes duplicate shell, planning, and delegation from zero-change follow-up recovery', () => {
    const tools = [
      'shell',
      'read_file',
      'list_files',
      'search_files',
      'write_file',
      'edit_file',
      'multi_edit',
      'generate_image',
      'dispatch_agent',
      'propose_plan',
      'backend_query',
    ].map((name) => ({ type: 'function', function: { name } }));

    expect(selectZeroToolRecoveryTools(tools, { isFollowUp: true })
      .map((tool: any) => tool.function.name)).toEqual([
      'read_file',
      'list_files',
      'search_files',
      'write_file',
      'edit_file',
      'multi_edit',
      'generate_image',
      'backend_query',
    ]);
    expect(selectZeroToolRecoveryTools(tools, { isFollowUp: false })).toBe(tools);
  });

  it('targets the game root directly for an initial game recovery', () => {
    const directive = zeroToolRecoveryDirective({ scaffoldId: 'scaffold-game' });
    expect(directive).toContain('Rewrite src/game.js now');
    expect(directive).not.toContain('plan.md');
    expect(directive).toContain('Do not plan, create tasks, read more files');
  });

  it('drives a primary governor stop through one bounded recovery loop and a real edit', async () => {
    const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-tool-recovery-loop-'));
    await fs.mkdir(path.join(projectDir, 'src'), { recursive: true });
    await fs.writeFile(path.join(projectDir, 'src', 'app.js'), 'before');
    const session = {
      sessionId: 'session-1',
      scaffoldId: 'scaffold-vanilla',
      _governorEnabled: true,
      tasks: [],
      projectDir,
    };
    const primary = createZeroToolRecoveryGovernor(session);
    let primaryDecision;
    for (let turn = 0; turn < 10; turn += 1) {
      primaryDecision = primary.onTurnEnd({
        turn,
        assistantContent: 'I will inspect the file and make the requested change now.'.repeat(3),
        toolCalls: [],
        toolResults: [],
        finishReason: 'stop',
      });
      if (primaryDecision.action === 'stop') break;
    }
    expect(primaryDecision).toMatchObject({ action: 'stop' });

    const primaryDoneReason = `governor_${primaryDecision.reason}`;
    expect(primaryDoneReason).toMatch(/governor_(repeated-output|too-many-nudges)/);

    let providerTurn = 0;
    const provider = {
      streamChat: vi.fn(() => {
        providerTurn += 1;
        return (async function* () {
          if (providerTurn === 1) {
            yield {
              choices: [{
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: 'edit-1',
                    function: {
                      name: 'edit_file',
                      arguments: JSON.stringify({
                        path: 'src/app.js',
                        old_text: 'before',
                        new_text: 'after',
                      }),
                    },
                  }],
                },
                finish_reason: 'tool_calls',
              }],
            };
            return;
          }
          yield {
            choices: [{
              delta: { content: 'Implemented the latest request.' },
              finish_reason: 'stop',
            }],
          };
        })();
      }),
    };
    const editFile = vi.fn(async () => {
      await fs.writeFile(path.join(projectDir, 'src', 'app.js'), 'after');
      return 'OK: edited file';
    });
    const conversation = new ConversationManager({ contextWindow: 200_000 });
    conversation.setSystemPrompt('Use tools to edit the project.');
    conversation.addMessage({ role: 'user', content: 'Change the headline.' });
    session.conversation = conversation;
    session.provider = 'codebase-qwen';
    session.model = 'q27fp8';
    session.currentRoutingReceipt = { actualModel: 'q27fp8' };
    const abortController = new AbortController();
    const loopOptions: Record<string, unknown>[] = [];
    const recoveryTools = [
      'shell',
      'read_file',
      'edit_file',
      'multi_edit',
    ].map((name) => ({ type: 'function', function: { name } }));
    const createRecoveryProvider = vi.fn(() => provider);
    const createRecoveryLoop = vi.fn((options) => createZeroToolRecoveryLoop({
      ...options,
      onLoopOptions: (resolved) => loopOptions.push(resolved),
    }));
    try {
      const result = await retryZeroToolTurn({
        result: { fileCount: 0, doneEvent: { reason: primaryDoneReason } },
        session,
        sendAll: vi.fn(),
        actionLog: [],
        phase: null,
        conversation,
        abortController,
        provider: { streamChat: vi.fn() },
        allTools: recoveryTools,
        toolHandlers: { edit_file: editFile },
        touchAction: vi.fn(),
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        postEdit: null,
        isFollowUp: true,
      }, {
        restoreFiles: vi.fn(async () => []),
        createRecoveryProvider,
        createRecoveryLoop,
      });

      expect(result.fileCount).toBe(1);
      expect(await fs.readFile(path.join(projectDir, 'src', 'app.js'), 'utf8')).toBe('after');
      expect(editFile).toHaveBeenCalledOnce();
      expect(createRecoveryProvider).toHaveBeenCalledOnce();
      expect(createRecoveryLoop).toHaveBeenCalledOnce();
      expect(loopOptions).toHaveLength(1);
      expect(loopOptions[0]).toMatchObject({
        maxTurns: 10,
        isFollowUp: true,
        model: 'deepseek-v4-pro',
      });
      expect((loopOptions[0].allTools as Array<{ function: { name: string } }>)
        .map((tool) => tool.function.name)).toEqual([
        'read_file',
        'edit_file',
        'multi_edit',
      ]);
      expect(loopOptions[0].governor).not.toBe(primary);
      expect(provider.streamChat).toHaveBeenCalledTimes(2);
      const retryDirective = conversation.getMessages().find((message) =>
        message.role === 'user' && String(message.content).includes('did not change any project files'))
        ?.content;
      expect(retryDirective).toContain('latest user request');
      expect(retryDirective).not.toContain('plan.md');
      expect(session.currentRoutingReceipt.recoveryEscalation).toMatchObject({
        status: 'completed',
        fileCount: 1,
        doneReason: 'complete',
      });
    } finally {
      await fs.rm(projectDir, { recursive: true, force: true });
    }
  });

  it('executes the one-shot Pro recovery after a zero-file governor_stuck-repetition stop', async () => {
    const recoveryLoop = Symbol('recovery-loop');
    const createRecoveryProvider = vi.fn(() => ({ streamChat: vi.fn() }));
    const createRecoveryLoop = vi.fn(() => recoveryLoop);
    const processRecoveryEvents = vi.fn(async (loop) => {
      expect(loop).toBe(recoveryLoop);
      return {
        fileCount: 1,
        doneEvent: { reason: 'complete' },
        lastAgentMessage: 'Fixed the submit handler.',
      };
    });
    const session: any = {
      sessionId: 'review-flow-session',
      projectDir: '/tmp/review-flow',
      scaffoldId: 'scaffold-vanilla',
      provider: 'codebase-qwen',
      model: 'q27fp8',
      currentRoutingReceipt: { actualModel: 'q27fp8' },
    };

    const result = await retryZeroToolTurn({
      result: { fileCount: 0, doneEvent: { reason: 'governor_stuck-repetition' } },
      session,
      sendAll: vi.fn(),
      actionLog: [],
      phase: null,
      conversation: { addMessage: vi.fn() },
      abortController: new AbortController(),
      provider: { streamChat: vi.fn() },
      allTools: [],
      toolHandlers: {},
      touchAction: vi.fn(),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      postEdit: null,
      isFollowUp: true,
    }, {
      restoreFiles: vi.fn(async () => []),
      createRecoveryProvider,
      createRecoveryLoop,
      processRecoveryEvents,
    });

    expect(result).toMatchObject({
      fileCount: 1,
      doneEvent: { reason: 'complete' },
      lastAgentMessage: 'Fixed the submit handler.',
    });
    expect(createRecoveryProvider).toHaveBeenCalledOnce();
    expect(createRecoveryLoop).toHaveBeenCalledOnce();
    expect(session.currentRoutingReceipt.actualModel).toBe('deepseek-v4-pro');
    expect(session.currentRoutingReceipt.recoveryEscalation).toMatchObject({
      status: 'completed',
      fileCount: 1,
      doneReason: 'complete',
    });
  });

  it('records a completed Pro recovery that writes zero files', async () => {
    const receipt = {} as Record<string, unknown>;
    const session = { currentRoutingReceipt: { actualModel: 'q27fp8' } };
    const result = await executeZeroToolRecovery({
      session,
      receipt,
      model: 'deepseek-v4-pro',
      signal: new AbortController().signal,
      run: async () => ({ fileCount: 0, doneEvent: { reason: 'complete' } }),
    });
    expect(result.fileCount).toBe(0);
    expect(session.currentRoutingReceipt.actualModel).toBe('deepseek-v4-pro');
    expect(receipt).toMatchObject({
      status: 'completed',
      fileCount: 0,
      doneReason: 'complete',
    });
    expect(receipt.executedAt).toEqual(expect.any(Number));
    expect(receipt.completedAt).toEqual(expect.any(Number));
  });

  it.each([
    { aborted: false, status: 'failed', reason: 'error' },
    { aborted: true, status: 'aborted', reason: 'aborted' },
  ])('records a thrown recovery as $status', async ({ aborted, status, reason }) => {
    const receipt = {} as Record<string, unknown>;
    const session = { currentRoutingReceipt: { actualModel: 'q27fp8' } };
    const abortController = new AbortController();
    if (aborted) abortController.abort();
    await expect(executeZeroToolRecovery({
      session,
      receipt,
      model: 'deepseek-v4-pro',
      signal: abortController.signal,
      run: async () => { throw new Error('provider failed'); },
    })).rejects.toThrow('provider failed');
    expect(receipt).toMatchObject({ status, doneReason: reason });
    expect(receipt.executedAt).toEqual(expect.any(Number));
    expect(receipt.completedAt).toEqual(expect.any(Number));
  });

  it.each([
    'governor_repeated-output',
    'governor_too-many-nudges',
    'governor_stuck-repetition',
    'max_turns',
    'error',
  ])('records returned incomplete reason %s as failed', async (doneReason) => {
    const receipt = {} as Record<string, unknown>;
    const session = { currentRoutingReceipt: { actualModel: 'q27fp8' } };
    await executeZeroToolRecovery({
      session,
      receipt,
      model: 'deepseek-v4-pro',
      signal: new AbortController().signal,
      run: async () => ({ fileCount: 0, doneEvent: { reason: doneReason } }),
    });
    expect(receipt).toMatchObject({ status: 'failed', doneReason, fileCount: 0 });
  });

  it('records a missing terminal event as failed', async () => {
    const receipt = {} as Record<string, unknown>;
    const session = { currentRoutingReceipt: { actualModel: 'q27fp8' } };
    await executeZeroToolRecovery({
      session,
      receipt,
      model: 'deepseek-v4-pro',
      signal: new AbortController().signal,
      run: async () => ({ fileCount: 0, doneEvent: null }),
    });
    expect(receipt).toMatchObject({
      status: 'failed',
      doneReason: 'missing-done-event',
      fileCount: 0,
    });
  });
});

describe('zero-tool Git provenance recovery', () => {
  it('counts shell-based source restoration but ignores platform metadata changes', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-tool-worktree-accounting-'));
    try {
      await execFileAsync('git', ['init', '-q'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.email', 'test@codebase.local'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.name', 'Codebase Test'], { cwd: dir });
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const original = `export function render() {\n${'  return "ready";\n'.repeat(80)}}\n`;
      await fs.writeFile(path.join(dir, 'src', 'home.js'), original);
      await fs.writeFile(path.join(dir, 'CONVERSATION.md'), 'before\n');
      await fs.writeFile(path.join(dir, '.codebase-metadata.json'), '{}\n');
      await execFileAsync('git', ['add', '.'], { cwd: dir });
      await execFileAsync('git', ['commit', '-qm', 'baseline'], { cwd: dir });
      await fs.writeFile(path.join(dir, 'src', 'home.js'), 'export const deliberatelyBroken = ;\n');

      const before = await captureProjectWorktreeState(dir);
      await execFileAsync('git', ['checkout', '--', 'src/home.js'], { cwd: dir });
      await fs.appendFile(path.join(dir, 'CONVERSATION.md'), 'runtime transcript\n');
      await fs.writeFile(path.join(dir, '.codebase-metadata.json'), '{"status":"running"}\n');

      await expect(findProjectWorktreeChanges(dir, before))
        .resolves.toEqual(['src/home.js']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('does not count Codebase-managed file changes as project edits', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-tool-platform-accounting-'));
    try {
      await execFileAsync('git', ['init', '-q'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.email', 'test@codebase.local'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.name', 'Codebase Test'], { cwd: dir });
      await fs.writeFile(path.join(dir, 'CONVERSATION.md'), 'before\n');
      await fs.writeFile(path.join(dir, 'plan.md'), '- [ ] task\n');
      await execFileAsync('git', ['add', '.'], { cwd: dir });
      await execFileAsync('git', ['commit', '-qm', 'baseline'], { cwd: dir });

      const before = await captureProjectWorktreeState(dir);
      await fs.appendFile(path.join(dir, 'CONVERSATION.md'), 'after\n');
      await fs.appendFile(path.join(dir, 'plan.md'), '- [x] task\n');

      await expect(findProjectWorktreeChanges(dir, before)).resolves.toEqual([]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('recognizes a shell-based Git restoration as resolved damage', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-tool-shell-recovery-'));
    try {
      await execFileAsync('git', ['init', '-q'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.email', 'test@codebase.local'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.name', 'Codebase Test'], { cwd: dir });
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const original = `export function render() {\n${'  return "ready";\n'.repeat(80)}}\n`;
      await fs.writeFile(path.join(dir, 'src', 'home.js'), original);
      await execFileAsync('git', ['add', '.'], { cwd: dir });
      await execFileAsync('git', ['commit', '-qm', 'baseline'], { cwd: dir });
      await fs.writeFile(path.join(dir, 'src', 'home.js'), 'export const deliberatelyBroken = ;\n');

      const damaged = await captureCatastrophicallyDamagedTrackedFiles(dir);
      expect(damaged).toEqual(['src/home.js']);
      await execFileAsync('git', ['checkout', '--', 'src/home.js'], { cwd: dir });
      await expect(findResolvedCatastrophicDamage(dir, damaged))
        .resolves.toEqual(['src/home.js']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('captures catastrophic damage even when it is already committed', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-tool-committed-capture-'));
    try {
      await execFileAsync('git', ['init', '-q'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.email', 'test@codebase.local'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.name', 'Codebase Test'], { cwd: dir });
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src', 'home.js'), 'export const deliberatelyBroken = ;\n');
      await execFileAsync('git', ['add', '.'], { cwd: dir });
      await execFileAsync('git', ['commit', '-qm', 'broken snapshot'], { cwd: dir });

      await expect(captureCatastrophicallyDamagedTrackedFiles(dir))
        .resolves.toEqual(['src/home.js']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('restores only a catastrophically truncated tracked source file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-tool-recovery-'));
    try {
      await execFileAsync('git', ['init', '-q'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.email', 'test@codebase.local'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.name', 'Codebase Test'], { cwd: dir });
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const original = `export function render() {\n${'  return "ready";\n'.repeat(80)}}\n`;
      await fs.writeFile(path.join(dir, 'src', 'home.js'), original);
      await fs.writeFile(path.join(dir, 'src', 'small.js'), 'export const ok = 1;\n');
      await execFileAsync('git', ['add', '.'], { cwd: dir });
      await execFileAsync('git', ['commit', '-qm', 'baseline'], { cwd: dir });

      await fs.writeFile(path.join(dir, 'src', 'home.js'), 'export const deliberatelyBroken = ;\n');
      await fs.writeFile(path.join(dir, 'src', 'small.js'), 'export const changed = 2;\n');

      await expect(restoreCatastrophicallyTruncatedTrackedFiles(dir))
        .resolves.toEqual(['src/home.js']);
      await expect(fs.readFile(path.join(dir, 'src', 'home.js'), 'utf-8')).resolves.toBe(original);
      await expect(fs.readFile(path.join(dir, 'src', 'small.js'), 'utf-8'))
        .resolves.toBe('export const changed = 2;\n');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('restores a catastrophic truncation committed by the file API', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zero-tool-committed-recovery-'));
    try {
      await execFileAsync('git', ['init', '-q'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.email', 'test@codebase.local'], { cwd: dir });
      await execFileAsync('git', ['config', 'user.name', 'Codebase Test'], { cwd: dir });
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const original = `export function render() {\n${'  return "ready";\n'.repeat(80)}}\n`;
      await fs.writeFile(path.join(dir, 'src', 'home.js'), original);
      await execFileAsync('git', ['add', '.'], { cwd: dir });
      await execFileAsync('git', ['commit', '-qm', 'baseline'], { cwd: dir });

      await fs.writeFile(path.join(dir, 'src', 'home.js'), 'export const deliberatelyBroken = ;\n');
      await execFileAsync('git', ['add', '.'], { cwd: dir });
      await execFileAsync('git', ['commit', '-qm', 'file api update'], { cwd: dir });

      await expect(restoreCatastrophicallyTruncatedTrackedFiles(dir))
        .resolves.toEqual(['src/home.js']);
      await expect(fs.readFile(path.join(dir, 'src', 'home.js'), 'utf-8')).resolves.toBe(original);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
