/**
 * microcompact() — tier-1 compaction that clears stale bulky tool results
 * without an LLM call (modeled on Claude Code's microcompact).
 */
import { describe, it, expect } from 'vitest';
import { ConversationManager } from '../agent/conversationManager.js';

const BIG = 'x'.repeat(5_000);

/** Push an assistant tool_call + matching tool result pair. */
function pushPair(cm: any, id: string, toolName: string, content: string, viaField = false) {
  cm.addMessage({
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name: toolName, arguments: '{}' } }],
  });
  const msg: any = { role: 'tool', tool_call_id: id, content };
  if (viaField) msg._toolName = toolName;
  cm.addMessage(msg);
}

function build(pairs: number, toolName = 'shell') {
  const cm = new ConversationManager({ contextWindow: 100_000 });
  cm.setSystemPrompt('sys');
  for (let i = 0; i < pairs; i++) pushPair(cm, `c${i}`, toolName, `${BIG}-${i}`);
  return cm;
}

describe('ConversationManager.microcompact', () => {
  it('clears old bulky compactable results, keeps the recent tail intact', () => {
    // 12 shell pairs = 24 messages (+system). keepRecentMessages=8 protects
    // the last 8 messages (4 pairs); MICROCOMPACT_KEEP_RECENT=6 then keeps
    // the most recent 6 candidates outside that window too.
    const cm = build(12);
    const before = cm.estimateTotalTokens();
    const { cleared, charsSaved } = cm.microcompact();

    expect(cleared).toBeGreaterThan(0);
    expect(charsSaved).toBeGreaterThan(0);
    expect(cm.estimateTotalTokens()).toBeLessThan(before);

    const msgs = cm.getMessages();
    // Structure intact: same count, every tool_call still answered.
    expect(msgs).toHaveLength(1 + 24);
    // The newest result is untouched.
    expect(msgs[msgs.length - 1].content).toBe(`${BIG}-11`);
    // The oldest result was cleared with the marker.
    expect(msgs[2].content).toMatch(/cleared to save context/);
    expect(msgs[2].tool_call_id).toBe('c0');
  });

  it('classifies via _toolName when assistant tool_calls are absent', () => {
    const cm = new ConversationManager({ contextWindow: 100_000 });
    cm.setSystemPrompt('sys');
    // Orphan-style tool results (no assistant tool_calls), name via _toolName.
    for (let i = 0; i < 16; i++) {
      cm.addMessage({ role: 'tool', tool_call_id: `t${i}`, _toolName: 'read_file', content: `${BIG}-${i}` } as any);
    }
    const { cleared } = cm.microcompact();
    expect(cleared).toBeGreaterThan(0);
  });

  it('never touches non-compactable tools or tiny results', () => {
    const cm = new ConversationManager({ contextWindow: 100_000 });
    cm.setSystemPrompt('sys');
    for (let i = 0; i < 10; i++) pushPair(cm, `task${i}`, 'task_update', BIG);
    for (let i = 0; i < 10; i++) pushPair(cm, `tiny${i}`, 'shell', 'exit 0');
    const { cleared } = cm.microcompact();
    expect(cleared).toBe(0);
    expect(cm.getMessages().every((m: any) => !/cleared to save context/.test(m.content ?? ''))).toBe(true);
  });

  it('is idempotent — second pass clears nothing new', () => {
    const cm = build(14);
    const first = cm.microcompact();
    expect(first.cleared).toBeGreaterThan(0);
    const second = cm.microcompact();
    expect(second.cleared).toBe(0);
  });

  it('keeps at least the most recent compactable results', () => {
    const cm = build(20);
    cm.microcompact();
    const msgs = cm.getMessages();
    const intact = msgs.filter((m: any) => m.role === 'tool' && String(m.content).startsWith(BIG));
    // 6 kept by MICROCOMPACT_KEEP_RECENT + any inside the protected tail.
    expect(intact.length).toBeGreaterThanOrEqual(6);
  });
});

describe('ConversationManager.closeDanglingToolCalls', () => {
  it('closes unanswered tail tool_calls and is idempotent', () => {
    const cm = new ConversationManager({ contextWindow: 100_000 });
    cm.setSystemPrompt('sys');
    cm.addMessage({
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: 'a', type: 'function', function: { name: 'shell', arguments: '{}' } },
        { id: 'b', type: 'function', function: { name: 'write_file', arguments: '{}' } },
      ],
    });
    cm.addMessage({ role: 'tool', tool_call_id: 'a', content: 'done' });
    expect(cm.closeDanglingToolCalls()).toBe(1);
    const msgs = cm.getMessages();
    const synthetic = msgs[msgs.length - 1] as any;
    expect(synthetic.role).toBe('tool');
    expect(synthetic.tool_call_id).toBe('b');
    expect(synthetic.content).toMatch(/did not run/);
    expect(cm.closeDanglingToolCalls()).toBe(0);
  });

  it('no-ops on a fully answered conversation', () => {
    const cm = new ConversationManager({ contextWindow: 100_000 });
    cm.setSystemPrompt('sys');
    cm.addMessage({
      role: 'assistant', content: null,
      tool_calls: [{ id: 'x', type: 'function', function: { name: 'shell', arguments: '{}' } }],
    });
    cm.addMessage({ role: 'tool', tool_call_id: 'x', content: 'ok' });
    cm.addMessage({ role: 'assistant', content: 'all done' });
    expect(cm.closeDanglingToolCalls()).toBe(0);
  });
});
