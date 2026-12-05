import { describe, expect, it, vi } from 'vitest';
// @ts-ignore - JS module without type declarations
import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';
// @ts-ignore - JS module without type declarations
import { createFauxProvider } from '../agent/fauxProvider.js';

/**
 * Phase 2.2 — postEdit hook in agentLoop.
 *
 * Fires once per successful edit_file / multi_edit / write_file call,
 * lets the caller return a string that gets injected into the
 * conversation as a system-reminder for the next turn. The seam for
 * diagnostics injection (post-edit tsc/eslint runs) and audit logs.
 */

function createConversation() {
  const messages: any[] = [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'build something' },
  ];
  return {
    messages,
    getMessages: () => [...messages],
    addMessage: (message: any) => messages.push(message),
    estimateTotalTokens: () => 100,
    needsCompaction: () => false,
    recordUsage: () => {},
    getStats: () => ({ messageCount: messages.length }),
    contextWindow: 128_000,
  };
}

async function drain(gen: AsyncGenerator<any>) {
  const events: any[] = [];
  for await (const e of gen) events.push(e);
  return events;
}

describe('postEdit hook — fires for edit-class tools', () => {
  it('fires for a successful edit_file call', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'src/App.tsx' } }] },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(null);
    const conversation = createConversation();

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation,
      tools: [],
      toolHandlers: { edit_file: async () => 'Edited src/App.tsx: replaced 2 lines with 3 lines' },
      postEdit,
      maxTurns: 3,
    }));

    expect(postEdit).toHaveBeenCalledTimes(1);
    expect(postEdit).toHaveBeenCalledWith(expect.objectContaining({
      tool: 'edit_file',
      paths: ['src/App.tsx'],
      success: true,
      output: expect.stringContaining('Edited src/App.tsx'),
    }));
  });

  it('fires for write_file with a single path', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'write_file', args: { path: 'styles.css', content: 'body{}' } }] },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(null);

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation: createConversation(),
      tools: [],
      toolHandlers: { write_file: async () => 'Created styles.css (1 lines, 6 bytes)' },
      postEdit,
      maxTurns: 3,
    }));

    expect(postEdit).toHaveBeenCalledWith(expect.objectContaining({
      tool: 'write_file',
      paths: ['styles.css'],
      success: true,
    }));
  });

  it('fires for multi_edit with deduplicated paths from edits[]', async () => {
    const provider = createFauxProvider([
      {
        toolCalls: [{
          id: 'c1',
          name: 'multi_edit',
          args: {
            edits: [
              { path: 'a.ts', old_text: 'x', new_text: 'y' },
              { path: 'a.ts', old_text: 'p', new_text: 'q' },
              { path: 'b.ts', old_text: 'm', new_text: 'n' },
            ],
          },
        }],
      },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(null);

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation: createConversation(),
      tools: [],
      toolHandlers: { multi_edit: async () => '## multi_edit results: 3 ok, 0 failed, 3 total\n[OK]' },
      postEdit,
      maxTurns: 3,
    }));

    const args = postEdit.mock.calls[0][0];
    expect(args.tool).toBe('multi_edit');
    expect(args.paths.sort()).toEqual(['a.ts', 'b.ts']);
  });

  it('describes the completed edit batch on every successful edit hook', async () => {
    const provider = createFauxProvider([
      {
        toolCalls: [
          { id: 'c1', name: 'write_file', args: { path: 'src/A.tsx', content: 'export {}' } },
          { id: 'c2', name: 'write_file', args: { path: 'src/B.tsx', content: 'export {}' } },
        ],
      },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(null);

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation: createConversation(),
      tools: [],
      toolHandlers: { write_file: async ({ path }: any) => `Created ${path}` },
      postEdit,
      maxTurns: 3,
    }));

    expect(postEdit).toHaveBeenCalledTimes(2);
    expect(postEdit.mock.calls.map(([payload]) => payload.editBatch)).toEqual([
      {
        index: 0,
        count: 2,
        paths: ['src/A.tsx', 'src/B.tsx'],
        isLast: false,
      },
      {
        index: 1,
        count: 2,
        paths: ['src/A.tsx', 'src/B.tsx'],
        isLast: true,
      },
    ]);
  });
});

describe('postEdit hook — does NOT fire on non-edit-class tools or failures', () => {
  it('does not fire for read_file', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'read_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(null);

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation: createConversation(),
      tools: [],
      toolHandlers: { read_file: async () => 'File: a.ts...' },
      postEdit,
      maxTurns: 3,
    }));

    expect(postEdit).not.toHaveBeenCalled();
  });

  it('does not fire when the tool returned an Error: result', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(null);

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation: createConversation(),
      tools: [],
      toolHandlers: { edit_file: async () => 'Error: file not found' },
      postEdit,
      maxTurns: 3,
    }));

    expect(postEdit).not.toHaveBeenCalled();
  });

  it('does not fire for shell or other non-edit tools', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'shell', args: { command: 'ls' } }] },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(null);

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation: createConversation(),
      tools: [],
      toolHandlers: { shell: async () => 'output\nExit code: 0' },
      postEdit,
      maxTurns: 3,
    }));

    expect(postEdit).not.toHaveBeenCalled();
  });
});

describe('postEdit hook — return value drives system-reminder injection', () => {
  it('injects a system-reminder when the hook returns a non-empty string', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const conversation = createConversation();
    const postEdit = vi.fn().mockResolvedValue('tsc reports 1 error in a.ts:5');

    const events = await drain(agentLoop({
      provider,
      model: 'faux',
      conversation,
      tools: [],
      toolHandlers: { edit_file: async () => 'Edited a.ts' },
      postEdit,
      maxTurns: 3,
    }));

    // The reminder lands in the conversation as a system-reminder-tagged user message.
    const reminderMsg = conversation.messages.find(
      (m: any) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('tsc reports'),
    );
    expect(reminderMsg).toBeDefined();
    expect(reminderMsg.content).toMatch(/<system-reminder>/);
    expect(reminderMsg.content).toContain('tsc reports 1 error in a.ts:5');

    // And a STEERING_MESSAGES event with source: 'post-edit' is emitted.
    const steeringEvents = events.filter(
      (e) => e.type === AgentEvent.STEERING_MESSAGES && (e as any).source === 'post-edit',
    );
    expect(steeringEvents).toHaveLength(1);
    // Not a recognised diagnostics header, so no specific kind is claimed.
    expect((steeringEvents[0] as any).kinds).toEqual([]);
  });

  it('tags the post-edit event with what the diagnostics reported', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const postEdit = vi.fn().mockResolvedValue(
      '[Diagnostics] tsc --noEmit reports 1 error. Fix these in your next edit before claiming the build is done:\n- a.ts(5,1): error TS2322',
    );

    const events = await drain(agentLoop({
      provider,
      model: 'faux',
      conversation: createConversation(),
      tools: [],
      toolHandlers: { edit_file: async () => 'Edited a.ts' },
      postEdit,
      maxTurns: 3,
    }));

    const steering = events.find((e) => e.type === AgentEvent.STEERING_MESSAGES) as any;
    expect(steering).toMatchObject({ source: 'post-edit', kinds: ['type-errors'] });
  });

  it('does NOT inject anything when the hook returns null', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const conversation = createConversation();

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation,
      tools: [],
      toolHandlers: { edit_file: async () => 'Edited a.ts' },
      postEdit: async () => null,
      maxTurns: 3,
    }));

    const sysReminderMsgs = conversation.messages.filter(
      (m: any) => typeof m.content === 'string' && m.content.includes('<system-reminder>'),
    );
    expect(sysReminderMsgs).toHaveLength(0);
  });

  it('does NOT inject anything when the hook returns an empty string', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const conversation = createConversation();

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation,
      tools: [],
      toolHandlers: { edit_file: async () => 'Edited a.ts' },
      postEdit: async () => '',
      maxTurns: 3,
    }));

    const sysReminderMsgs = conversation.messages.filter(
      (m: any) => typeof m.content === 'string' && m.content.includes('<system-reminder>'),
    );
    expect(sysReminderMsgs).toHaveLength(0);
  });
});

describe('postEdit hook — error isolation', () => {
  it('a thrown error in the hook does not break the build', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const conversation = createConversation();

    const events = await drain(agentLoop({
      provider,
      model: 'faux',
      conversation,
      tools: [],
      toolHandlers: { edit_file: async () => 'Edited a.ts' },
      postEdit: async () => {
        throw new Error('diagnostics consumer is broken');
      },
      maxTurns: 3,
    }));

    // Build still completes normally.
    expect(events.find((e) => e.type === AgentEvent.DONE && e.reason === 'complete')).toBeDefined();
  });
});

describe('postEdit hook — backward compatibility', () => {
  it('omitting the option preserves prior behaviour exactly', async () => {
    const provider = createFauxProvider([
      { toolCalls: [{ id: 'c1', name: 'edit_file', args: { path: 'a.ts' } }] },
      { text: 'done' },
    ]);
    const conversation = createConversation();

    await drain(agentLoop({
      provider,
      model: 'faux',
      conversation,
      tools: [],
      toolHandlers: { edit_file: async () => 'Edited a.ts' },
      // no postEdit
      maxTurns: 3,
    }));

    const sysReminderMsgs = conversation.messages.filter(
      (m: any) => typeof m.content === 'string' && m.content.includes('<system-reminder>'),
    );
    expect(sysReminderMsgs).toHaveLength(0);
  });
});
