/**
 * Replays the 2026-09-27 production failure through the REAL agent loop,
 * governor and backend tool handlers: kimi-k3 called backend_create_table,
 * TrailBase answered 404 on /api/_admin/table, and three identical errors
 * stopped the build as a tool-error spiral before app/page.tsx was written.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const orchestrator = vi.hoisted(() => ({
  provisionBackend: vi.fn(),
  createTable: vi.fn(),
  seedRows: vi.fn(),
  queryRows: vi.fn(),
}));
vi.mock('../lib/trailbaseOrchestrator.js', () => orchestrator);
vi.mock('../services/discordAlerts.js', () => ({
  sendOpsAlert: vi.fn(async (_alert: any) => ({ sent: true })),
  resolveOpsAlert: vi.fn(async () => ({ sent: true })),
}));
import { createToolHandlers } from '../agent/toolHandlers.js';
import { markBuildStarted } from '../agent/buildRuntimeState.js';
import { agentLoop, AgentEvent } from '../agent/agentLoop.js';
import { createGovernor } from '../agent/governor.js';
import { ConversationManager } from '../agent/conversationManager.js';
import { BACKEND_TOOL_DEFINITIONS } from '../agent/toolDefinitions.js';
import {
  TrailbasePlatformError,
  _resetBackendCapabilityForTests,
  isBackendKnownUnavailable,
} from '../lib/backendCapability.js';

const WRITE_FILE_TOOL = {
  type: 'function',
  function: { name: 'write_file', description: 'write', parameters: { type: 'object', properties: {} } },
};

function scriptedModel(turns: any[], seenToolNames: string[][]) {
  let call = 0;
  return {
    streamChat({ tools }: any) {
      seenToolNames.push(tools.map((t: any) => t.function.name));
      const t = turns[Math.min(call, turns.length - 1)];
      call++;
      return (async function* () {
        if (t.text) {
          yield { choices: [{ delta: { content: t.text }, finish_reason: 'stop' }] };
        } else {
          const tool_calls = t.tools.map((tool: any, i: number) => ({
            index: i,
            id: `c${call}_${i}`,
            function: { name: tool.name, arguments: JSON.stringify(tool.args) },
          }));
          yield { choices: [{ delta: { tool_calls }, finish_reason: 'tool_calls' }] };
        }
        yield { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } };
      })();
    },
  };
}

const RECIPES = { name: 'recipes', columns: [{ name: 'title', type: 'text' }] };
const FAVORITES = { name: 'favorites', columns: [{ name: 'recipe_id', type: 'text' }] };

async function runBuild(turns: any[], session: any) {
  const handlers: any = createToolHandlers('/tmp/backend-degrade-project', { projectId: 'p1', session });
  handlers.write_file = async () => 'OK: wrote file';
  const seenToolNames: string[][] = [];
  const conversation = new ConversationManager({ contextWindow: 200_000 });
  conversation.setSystemPrompt('sys');
  conversation.addMessage({ role: 'user', content: 'A recipe-sharing app with search and favorites' });
  const events: any[] = [];
  const loopOptions: any = {
    provider: scriptedModel(turns, seenToolNames),
    model: 'sim',
    conversation,
    tools: [WRITE_FILE_TOOL, ...BACKEND_TOOL_DEFINITIONS],
    toolHandlers: handlers,
    maxTurns: 12,
    session,
    governor: createGovernor({ enabled: true, sessionId: session.sessionId, session }),
  };
  for await (const ev of agentLoop(loopOptions)) {
    events.push(ev);
  }
  const toolResults = events.filter((e) => e.type === AgentEvent.TOOL_RESULT);
  return {
    done: events.find((e) => e.type === AgentEvent.DONE),
    stops: events.filter((e) => e.type === AgentEvent.GOVERNOR_STOP),
    toolResults,
    seenToolNames,
  };
}

beforeEach(() => {
  _resetBackendCapabilityForTests();
  for (const fn of Object.values(orchestrator)) fn.mockReset();
  orchestrator.provisionBackend.mockResolvedValue({ publicUrl: 'https://codebase.design/app-api/p1' });
});

describe('a broken app backend cannot fail a build', () => {
  it('drops backend tools after a platform 404 and lets the build finish on localStorage', async () => {
    orchestrator.createTable.mockRejectedValue(
      new TrailbasePlatformError('create table failed (404): ', { status: 404 }),
    );
    const session: any = { sessionId: 'degrade-404', tasks: [] };

    const { done, stops, toolResults, seenToolNames } = await runBuild([
      { tools: [{ name: 'backend_create_table', args: RECIPES }] },
      { tools: [{ name: 'backend_create_table', args: FAVORITES }] },
      { tools: [{ name: 'backend_create_table', args: RECIPES }] },
      { tools: [{ name: 'backend_create_table', args: RECIPES }] },
      { tools: [{ name: 'write_file', args: { path: 'app/page.tsx', content: 'export default 1' } }] },
      { text: 'Done. Recipes and favorites are saved in this browser with localStorage.' },
    ], session);

    expect(stops).toHaveLength(0);
    expect(done?.reason).toBe('complete');
    expect(String(done?.reason)).not.toContain('tool-error-spiral');
    expect(orchestrator.createTable).toHaveBeenCalledTimes(1);
    expect(session.backendUnavailable).toBe(true);
    expect(isBackendKnownUnavailable()).toBe(true);

    const first = String(toolResults[0]?.output ?? toolResults[0]?.result ?? '');
    expect(first).toContain('app backend is unavailable in this environment');
    expect(first).toContain('localStorage');
    expect(first).not.toMatch(/^Error/);

    expect(seenToolNames[0]).toContain('backend_create_table');
    for (const names of seenToolNames.slice(1)) {
      expect(names.some((name) => name.startsWith('backend_'))).toBe(false);
      expect(names).toContain('write_file');
    }
  });

  it('treats an unreachable control plane the same way', async () => {
    orchestrator.provisionBackend.mockRejectedValue(new TypeError('fetch failed'));
    const session: any = { sessionId: 'degrade-network', tasks: [] };

    const { stops, seenToolNames } = await runBuild([
      { tools: [{ name: 'backend_create_table', args: RECIPES }] },
      { tools: [{ name: 'write_file', args: { path: 'app/page.tsx', content: 'x' } }] },
      { text: 'Done. Data is kept in this browser with localStorage for now.' },
    ], session);

    expect(stops).toHaveLength(0);
    expect(session.backendUnavailable).toBe(true);
    expect(seenToolNames[1].some((name) => name.startsWith('backend_'))).toBe(false);
  });

  it('offers backend tools again on the next build once the platform has recovered', async () => {
    orchestrator.createTable.mockRejectedValue(
      new TrailbasePlatformError('create table failed (404): ', { status: 404 }),
    );
    const session: any = { sessionId: 'degrade-then-recover', tasks: [] };
    await runBuild([
      { tools: [{ name: 'backend_create_table', args: RECIPES }] },
      { tools: [{ name: 'write_file', args: { path: 'app/page.tsx', content: 'x' } }] },
      { text: 'Done.' },
    ], session);
    expect(session.backendUnavailable).toBe(true);

    // The process-level verdict expires and the admin route answers again.
    _resetBackendCapabilityForTests();
    orchestrator.createTable.mockResolvedValue({
      name: 'recipes', columns: [{ name: 'title', type: 'text' }], recordApiBase: '/api/records/v1/recipes',
    });

    markBuildStarted(session);
    const { seenToolNames, toolResults } = await runBuild([
      { tools: [{ name: 'backend_create_table', args: RECIPES }] },
      { text: 'Done. Recipes live in the app backend.' },
    ], session);

    expect(session.backendUnavailable).toBeUndefined();
    expect(seenToolNames[0]).toContain('backend_create_table');
    expect(orchestrator.createTable).toHaveBeenCalledTimes(2);
    expect(String(toolResults[0]?.output ?? toolResults[0]?.result ?? '')).not.toContain('app backend is unavailable');
  });

  it('keeps counting genuine model-argument errors toward the spiral', async () => {
    orchestrator.createTable.mockRejectedValue(
      new Error('Unsupported column type "date" for "made" (use text|integer|real|blob)'),
    );
    const session: any = { sessionId: 'model-arg-error', tasks: [] };
    const badTable = { name: 'recipes', columns: [{ name: 'made', type: 'date' }] };

    const { done, seenToolNames } = await runBuild([
      { tools: [{ name: 'backend_create_table', args: badTable }] },
    ], session);

    expect(String(done?.reason)).toContain('tool-error-spiral');
    expect(session.backendUnavailable).toBeUndefined();
    expect(isBackendKnownUnavailable()).toBe(false);
    for (const names of seenToolNames) expect(names).toContain('backend_create_table');
  });
});
