import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { ConversationManager } from '../agent/conversationManager.js';

function managerWithHistory() {
  const m = new ConversationManager({ systemPrompt: 'sys', keepRecentMessages: 8 });
  m.addMessage({ role: 'user', content: 'build me an app' });
  // Ten turns of assistant(tool_calls x2) + 2 tool results each, arranged so
  // a count-based keep-window of 8 starts INSIDE a tool block.
  for (let i = 0; i < 10; i += 1) {
    m.addMessage({
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: `a${i}`, type: 'function', function: { name: 'write_file', arguments: { path: `f${i}.js` } } },
        { id: `b${i}`, type: 'function', function: { name: 'shell', arguments: `{"command":"check ${i}"}` } },
      ],
    });
    m.addMessage({ role: 'tool', tool_call_id: `a${i}`, _toolName: 'write_file', content: `wrote f${i}.js` });
    m.addMessage({ role: 'tool', tool_call_id: `b${i}`, _toolName: 'shell', content: `checked ${i}` });
  }
  m.addMessage({ role: 'assistant', content: 'done with phase' });
  return m;
}

describe('compaction correctness (audit C1)', () => {
  it('never leaves an orphaned tool message at the start of the kept window', async () => {
    const m = managerWithHistory();
    const llmCall = vi.fn().mockResolvedValue('Summary of earlier work.');
    const ok = await m.compact(llmCall);
    expect(ok).toBe(true);

    const messages = m.getMessages();
    for (let i = 0; i < messages.length; i += 1) {
      if (messages[i].role !== 'tool') continue;
      // Every tool message must be preceded (transitively) by an assistant
      // message carrying its tool_call_id.
      let j = i - 1;
      while (j >= 0 && messages[j].role === 'tool') j -= 1;
      expect(messages[j]?.role).toBe('assistant');
      const ids = (messages[j].tool_calls || []).map((tc: any) => tc.id);
      expect(ids).toContain(messages[i].tool_call_id);
    }
  });

  it('summarizes object-valued tool arguments instead of throwing into silence', async () => {
    const m = managerWithHistory();
    const llmCall = vi.fn().mockResolvedValue('Summary.');
    const ok = await m.compact(llmCall);
    expect(ok).toBe(true); // used to return false forever via the swallowed TypeError
    const history = llmCall.mock.calls[0][0] ?? llmCall.mock.calls[0];
    const text = JSON.stringify(history);
    expect(text).toContain('write_file');
    expect(text).not.toContain('unknown:'); // _toolName now reaches the summary
  });
});
