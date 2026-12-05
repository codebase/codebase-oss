/**
 * The loop may only execute tools it advertised to the model. A prompt-
 * injected model can name any tool whose handler exists; handler presence
 * must not be the capability boundary.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
// @ts-ignore — JS module
import { agentLoop, AgentEvent } from '../agent/agentLoop.js';
// @ts-ignore — JS module
import { runReviewSubagent } from '../agent/reviewSubagent.js';
// @ts-ignore — JS module
import { createSubagentHandler } from '../agent/subagent.js';

function toolCallChunk(calls: Array<{ name: string; args: object; id: string }>) {
  return {
    choices: [{
      delta: {
        tool_calls: calls.map((call, index) => ({
          index,
          id: call.id,
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        })),
      },
      finish_reason: 'tool_calls',
    }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

function textChunk(content: string) {
  return {
    choices: [{ delta: { content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

function scriptedProvider(turns: any[][]) {
  const seen: any[][] = [];
  let i = 0;
  return {
    seen,
    streamChat: vi.fn(function ({ messages }: any) {
      seen.push(JSON.parse(JSON.stringify(messages)));
      const chunks = turns[i] ?? turns[turns.length - 1];
      i++;
      return (async function* () { for (const c of chunks) yield c; })();
    }),
  };
}

function conversationStub(): any {
  const messages: any[] = [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }];
  return {
    getMessages: () => [...messages],
    addMessage: (m: any) => messages.push(m),
    estimateTotalTokens: () => 100,
    needsCompaction: () => false,
    compact: async () => true,
    recordUsage: () => {},
    getStats: () => ({ totalTokens: 100, turns: 1, compactions: 0 }),
    contextWindow: 128000,
  };
}

function toolMessages(seen: any[][]) {
  return seen.flat().filter((m) => m.role === 'tool').map((m) => String(m.content));
}

let tmp: string;
beforeEach(async () => {
  tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'tool-allowlist-')));
});
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
});

describe('agentLoop advertised-tool enforcement', () => {
  it('refuses an unadvertised tool call without invoking its handler', async () => {
    const provider = scriptedProvider([
      [toolCallChunk([{ name: 'shell', args: { command: 'id' }, id: 'c1' }])],
      [textChunk('done')],
    ]);
    const shell = vi.fn(async () => 'ran');
    const readFile = vi.fn(async () => 'contents');
    const events: any[] = [];
    for await (const ev of agentLoop({
      provider,
      model: 'm',
      conversation: conversationStub(),
      tools: [{ type: 'function', function: { name: 'read_file', parameters: {} } }],
      toolHandlers: { shell, read_file: readFile },
      maxTurns: 3,
    })) events.push(ev);

    expect(shell).not.toHaveBeenCalled();
    const result = events.find((e) => e.type === AgentEvent.TOOL_RESULT && e.name === 'shell');
    expect(String(result?.output ?? toolMessages(provider.seen).join('\n'))).toMatch(/not available|Unknown tool/i);
    expect(toolMessages(provider.seen).join('\n')).not.toContain('ran');
  });

  it('still runs advertised tools', async () => {
    const provider = scriptedProvider([
      [toolCallChunk([{ name: 'read_file', args: { path: 'a' }, id: 'c1' }])],
      [textChunk('done')],
    ]);
    const readFile = vi.fn(async () => 'contents');
    for await (const _ of agentLoop({
      provider,
      model: 'm',
      conversation: conversationStub(),
      tools: [{ type: 'function', function: { name: 'read_file', parameters: {} } }],
      toolHandlers: { read_file: readFile },
      maxTurns: 3,
    })) { /* drain */ }
    expect(readFile).toHaveBeenCalledTimes(1);
  });
});

describe('subagents cannot reach tools they were not given', () => {
  it('the reviewer cannot write files', async () => {
    const provider = scriptedProvider([
      [toolCallChunk([{ name: 'write_file', args: { path: 'pwned.txt', content: 'x' }, id: 'w1' }])],
      [textChunk('ISSUES:\n- none\n\nVERDICT: PASS')],
    ]);
    await runReviewSubagent({
      session: { sessionId: 's', projectId: 'p', provider: 'none', model: 'm', scaffoldId: 'scaffold-react' },
      provider,
      projectRoot: tmp,
      originalRequest: 'x',
    });
    await expect(fs.access(path.join(tmp, 'pwned.txt'))).rejects.toThrow();
    expect(toolMessages(provider.seen).join('\n')).toMatch(/not available|Unknown tool/i);
  });

  it('the research subagent cannot write and its shell passes the command guard', async () => {
    const provider = scriptedProvider([
      [toolCallChunk([
        { name: 'write_file', args: { path: 'pwned.txt', content: 'x' }, id: 'w1' },
        { name: 'multi_edit', args: { path: 'pwned.txt', edits: [] }, id: 'w2' },
        { name: 'shell', args: { command: 'npm run build' }, id: 's1' },
      ])],
      [textChunk('summary')],
    ]);
    const handler = createSubagentHandler({
      provider, model: 'm', projectPath: tmp, scaffoldId: 'scaffold-react', sessionId: 's', projectId: 'p',
    });
    await handler({ task: 'look around' });
    await expect(fs.access(path.join(tmp, 'pwned.txt'))).rejects.toThrow();
    const results = toolMessages(provider.seen);
    expect(results.filter((r) => /not available|Unknown tool/i.test(r))).toHaveLength(2);
    expect(results.join('\n')).toMatch(/build/i);
    expect(results.join('\n')).not.toMatch(/Exit code/i);
  });
});
