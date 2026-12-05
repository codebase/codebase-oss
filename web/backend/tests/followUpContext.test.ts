import { describe, expect, it } from 'vitest';
import {
  buildFollowUpConversationContext,
  FOLLOW_UP_CONTEXT_BUDGET_CHARS,
} from '../ws/followUpContext.js';

describe('buildFollowUpConversationContext', () => {
  it('uses customer-facing build and chat history without raw agent messages', () => {
    const context = buildFollowUpConversationContext({
      followUpHistory: [
        { prompt: 'Add billing filters', summary: 'Added filters to the billing table' },
      ],
      chatHistory: [
        { role: 'user', content: 'Keep the table compact' },
        { role: 'assistant', content: 'I will preserve the dense layout.' },
      ],
      conversation: {
        messages: [
          { role: 'assistant', content: 'Internal tool narration that must stay out' },
        ],
      },
      compactedHistorySummary: 'Old model-generated summary that must stay out',
    });

    expect(context).toContain('Add billing filters');
    expect(context).toContain('Added filters to the billing table');
    expect(context).toContain('Keep the table compact');
    expect(context).toContain('preserve the dense layout');
    expect(context).not.toContain('Internal tool narration');
    expect(context).not.toContain('Old model-generated summary');
  });

  it('keeps only the newest configured history entries', () => {
    const context = buildFollowUpConversationContext({
      followUpHistory: Array.from({ length: 10 }, (_, index) => ({
        prompt: `build-${index}`,
        summary: `result-${index}`,
      })),
      chatHistory: Array.from({ length: 22 }, (_, index) => ({
        role: index % 2 ? 'assistant' : 'user',
        content: `chat-${index}`,
      })),
    });

    expect(context).not.toContain('build-0');
    expect(context).not.toContain('build-1');
    expect(context).toContain('build-2');
    expect(context).not.toContain('chat-0');
    expect(context).not.toMatch(/\*\*Assistant:\*\* chat-1(?:\n|$)/);
    expect(context).toContain('chat-2');
    expect(context).toContain('chat-21');
  });

  it('is bounded and drops older sections before newer customer chat', () => {
    const context = buildFollowUpConversationContext({
      followUpHistory: [{ prompt: 'old build '.repeat(100), summary: 'old result' }],
      chatHistory: [{ role: 'user', content: 'newest chat requirement' }],
    }, 120);

    expect(context.length).toBeLessThanOrEqual(120);
    expect(context).not.toContain('old build');
    expect(context).toContain('newest chat requirement');
  });

  it('uses the default finite context budget for invalid overrides', () => {
    const context = buildFollowUpConversationContext({
      chatHistory: [{ role: 'user', content: 'x'.repeat(FOLLOW_UP_CONTEXT_BUDGET_CHARS + 100) }],
    }, Number.NaN);

    expect(context.length).toBeLessThanOrEqual(FOLLOW_UP_CONTEXT_BUDGET_CHARS);
    expect(context).toContain('...[older context trimmed]...');
  });
});
