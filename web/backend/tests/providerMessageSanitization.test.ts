import { describe, expect, it } from 'vitest';
import { sanitizeOpenAIMessageMetadata } from '../agent/providers.js';

describe('OpenAI-compatible message metadata sanitization', () => {
  it('preserves completed in-house Qwen reasoning under its accepted wire field', () => {
    expect(sanitizeOpenAIMessageMetadata({
      role: 'assistant',
      content: null,
      reasoning_content: 'inspect the current component before editing',
      _governor: true,
      tool_calls: [{ id: 'call-1' }],
    }, 'codebase-qwen')).toEqual({
      role: 'assistant',
      content: null,
      reasoning: 'inspect the current component before editing',
      tool_calls: [{ id: 'call-1' }],
    });
  });

  it('strips reasoning and internal fields for other providers', () => {
    expect(sanitizeOpenAIMessageMetadata({
      role: 'assistant',
      content: 'done',
      reasoning_content: 'private reasoning',
      reasoning: 'alternate private reasoning',
      reasoning_details: [{ type: 'reasoning.encrypted', data: 'opaque' }],
      _internal: 'drop me',
    }, 'cerebras')).toEqual({ role: 'assistant', content: 'done' });
  });

  it('preserves OpenRouter assistant reasoning details without leaking internal fields', () => {
    const details = [{ type: 'reasoning.encrypted', data: 'opaque' }];
    expect(sanitizeOpenAIMessageMetadata({
      role: 'assistant', content: null, reasoning_details: details, _governor: true,
    }, 'openrouter')).toEqual({ role: 'assistant', content: null, reasoning_details: details });
    expect(sanitizeOpenAIMessageMetadata({
      role: 'user', content: 'continue', reasoning_details: details,
    }, 'openrouter')).toEqual({ role: 'user', content: 'continue' });
  });

  it('does not forward reasoning from non-assistant messages', () => {
    expect(sanitizeOpenAIMessageMetadata({
      role: 'user',
      content: 'continue',
      reasoning_content: 'not model history',
    }, 'codebase-qwen')).toEqual({ role: 'user', content: 'continue' });
  });
});
