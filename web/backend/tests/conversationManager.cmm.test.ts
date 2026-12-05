/**
 * Q-14 integration: ConversationManager.getMessages() consults
 * isChatContextManagerEnabled() before shipping messages to the provider.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ConversationManager } from '../agent/conversationManager.js';

describe('ConversationManager × ChatContextManager', () => {
  const priorFlag = process.env.CHAT_CONTEXT_MANAGER_ENABLED;
  beforeEach(() => { delete process.env.CHAT_CONTEXT_MANAGER_ENABLED; });
  afterEach(() => {
    if (priorFlag === undefined) delete process.env.CHAT_CONTEXT_MANAGER_ENABLED;
    else process.env.CHAT_CONTEXT_MANAGER_ENABLED = priorFlag;
  });

  it('returns messages unchanged when flag is off (default)', () => {
    const cm = new ConversationManager({ contextWindow: 8_000 });
    cm.setSystemPrompt('sys');
    cm.addMessage({ role: 'tool', tool_call_id: 't1', content: 'x'.repeat(200_000) });
    const out = cm.getMessages();
    expect(out).toHaveLength(2);
    expect(out[1].content.length).toBe(200_000);
  });

  it('trims old tool bodies when flag is on, without dropping structure', () => {
    process.env.CHAT_CONTEXT_MANAGER_ENABLED = 'true';
    const cm = new ConversationManager({ contextWindow: 8_000 });
    cm.setSystemPrompt('sys');
    cm.addMessage({ role: 'tool', tool_call_id: 't1', content: 'x'.repeat(200_000) });
    cm.addMessage({ role: 'assistant', content: 'ok' });
    cm.addMessage({ role: 'tool', tool_call_id: 't2', content: 'newest' });
    const out = cm.getMessages();
    expect(out).toHaveLength(4);
    // Oldest tool result was trimmed
    expect(out[1].content).toMatch(/^\[trimmed \d+ chars\]$/);
    expect(out[1].tool_call_id).toBe('t1');
    // Newest tool result preserved verbatim
    expect(out[3].content).toBe('newest');
  });
});
