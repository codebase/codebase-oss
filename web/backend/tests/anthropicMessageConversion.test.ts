import { describe, expect, it } from 'vitest';
import { convertMessagesToAnthropic } from '../agent/anthropicProvider.js';

describe('convertMessagesToAnthropic tool history', () => {
  it('keeps a valid adjacent tool use and result pair', () => {
    const converted = convertMessagesToAnthropic([
      { role: 'user', content: 'Inspect the file.' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [{
          id: 'call-1',
          type: 'function',
          function: { name: 'read_file', arguments: '{"path":"src/App.tsx"}' },
        }],
      },
      { role: 'tool', tool_call_id: 'call-1', content: 'file contents' },
    ]);

    expect(converted.messages[1].content).toContainEqual(expect.objectContaining({
      type: 'tool_use', id: 'call-1',
    }));
    expect(converted.messages[2].content).toContainEqual(expect.objectContaining({
      type: 'tool_result', tool_use_id: 'call-1',
    }));
  });

  it('drops an orphaned tool result left by compacted repair history', () => {
    const converted = convertMessagesToAnthropic([
      { role: 'user', content: 'Fix the tablet overflow.' },
      { role: 'assistant', content: 'I will repair the named control.' },
      { role: 'tool', tool_call_id: 'missing-call', content: 'stale tool output' },
      { role: 'assistant', content: 'Continuing the repair.' },
    ]);

    expect(JSON.stringify(converted.messages)).not.toContain('missing-call');
    expect(JSON.stringify(converted.messages)).not.toContain('stale tool output');
  });

  it('drops an orphaned tool use without removing adjacent text', () => {
    const converted = convertMessagesToAnthropic([
      { role: 'user', content: 'Fix the layout.' },
      {
        role: 'assistant',
        content: 'I inspected the component.',
        tool_calls: [{
          id: 'call-without-result',
          type: 'function',
          function: { name: 'read_file', arguments: '{}' },
        }],
      },
      { role: 'user', content: 'Continue without that stale call.' },
    ]);

    expect(JSON.stringify(converted.messages)).not.toContain('call-without-result');
    expect(JSON.stringify(converted.messages)).toContain('I inspected the component.');
  });
});
