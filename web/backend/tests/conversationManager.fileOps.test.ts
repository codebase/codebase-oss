import { describe, expect, it, vi } from 'vitest';
import {
  ConversationManager,
  extractFileOperationsFromMessages,
} from '../agent/conversationManager.js';

function toolCall(name: string, args: Record<string, unknown>) {
  return {
    id: `${name}-1`,
    type: 'function',
    function: {
      name,
      arguments: JSON.stringify(args),
    },
  };
}

describe('ConversationManager structured file-op compaction', () => {
  it('extracts read and modified files from assistant tool calls', () => {
    const details = extractFileOperationsFromMessages([
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          toolCall('read_file', { path: 'src/App.tsx' }),
          toolCall('write_file', { path: 'src/App.tsx', content: 'x' }),
          toolCall('multi_edit', {
            edits: [
              { path: 'app/page.tsx', old_text: 'a', new_text: 'b' },
              { path: 'app/layout.tsx', old_text: 'a', new_text: 'b' },
            ],
          }),
        ],
      },
    ]);

    expect(details).toEqual({
      readFiles: ['src/App.tsx'],
      modifiedFiles: ['app/layout.tsx', 'app/page.tsx', 'src/App.tsx'],
    });
  });

  it('preserves structured file operations across compaction summaries', async () => {
    const cm = new ConversationManager({
      contextWindow: 8_000,
      keepRecentMessages: 1,
    });
    cm.setSystemPrompt('system');
    cm.addMessage({
      role: 'assistant',
      content: '',
      tool_calls: [
        toolCall('read_file', { path: 'src/App.tsx' }),
        toolCall('edit_file', { path: 'src/App.tsx', old_text: 'old', new_text: 'new' }),
      ],
    });
    cm.addMessage({ role: 'tool', tool_call_id: 'read_file-1', name: 'read_file', content: 'file content' });
    cm.addMessage({ role: 'user', content: 'continue' });
    cm.addMessage({ role: 'assistant', content: 'done' });

    const llmCall = vi.fn(async ({ messages }) => {
      expect(messages[1].content).toContain('Structured file-operation trail to preserve');
      expect(messages[1].content).toContain('src/App.tsx');
      return '## Progress\nUpdated the app.';
    });

    await expect(cm.compact(llmCall)).resolves.toBe(true);

    expect(cm.getCompactionDetails()).toEqual({
      readFiles: ['src/App.tsx'],
      modifiedFiles: ['src/App.tsx'],
    });
    expect(cm.getMessages()[1].content).toContain('## File Operations');
    expect(cm.getMessages()[1].content).toContain('src/App.tsx');
  });
});
