import { describe, expect, it } from 'vitest';

import { coalesceLeadingSystemMessage } from '../agent/providers.js';

describe('single-leading-system provider messages', () => {
  it('merges a later compaction summary into the leading system prompt', () => {
    const messages = [
      { role: 'system', content: 'Build the requested app.' },
      { role: 'user', content: 'Initial request' },
      { role: 'system', content: 'Conversation compacted: preserve the current files.' },
      { role: 'user', content: 'Add a badge.' },
    ];

    expect(coalesceLeadingSystemMessage(messages)).toEqual([
      {
        role: 'system',
        content: 'Build the requested app.\n\n---\n\nConversation compacted: preserve the current files.',
      },
      { role: 'user', content: 'Initial request' },
      { role: 'user', content: 'Add a badge.' },
    ]);
    expect(messages).toHaveLength(4);
  });

  it('moves a lone late system message to index zero without mutating input', () => {
    const messages = [
      { role: 'user', content: 'Hello' },
      { role: 'system', content: 'System rules' },
    ];

    expect(coalesceLeadingSystemMessage(messages)).toEqual([
      { role: 'system', content: 'System rules' },
      { role: 'user', content: 'Hello' },
    ]);
    expect(messages[0]?.role).toBe('user');
  });

  it('leaves an already valid message order byte-for-byte equivalent', () => {
    const messages = [
      { role: 'system', content: 'System rules' },
      { role: 'user', content: 'Hello' },
    ];

    expect(coalesceLeadingSystemMessage(messages)).toEqual(messages);
  });
});
