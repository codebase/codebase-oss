import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/env.js', () => ({ env: { TAVILY_API_KEY: 'test-only-key' } }));
import { createSearchTools } from '../agent/tools/search.js';

const fetchMock = vi.fn();
const tools = createSearchTools({ root: '/tmp', log: { warn: vi.fn() } });

function untilAborted(signal: AbortSignal) {
  return new Promise<never>((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('web search cancellation', () => {
  it('does not contact the provider after Stop', async () => {
    const controller = new AbortController();
    controller.abort({ code: 'user-cancelled' });
    expect(await tools.web_search({ query: 'React docs' }, controller.signal)).toBe('Error: Web search stopped.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aborts an in-flight request when the user presses Stop', async () => {
    fetchMock.mockImplementation((_url, { signal }) => untilAborted(signal));
    const controller = new AbortController();
    const pending = tools.web_search({ query: 'React docs' }, controller.signal);
    controller.abort({ code: 'user-cancelled' });
    expect(await pending).toBe('Error: Web search stopped.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['headers', 'body'])('bounds stalled %s and does not retry a paid search', async (stage) => {
    fetchMock.mockImplementation((_url, { signal }) => stage === 'headers'
      ? untilAborted(signal)
      : Promise.resolve({ ok: true, json: () => untilAborted(signal) }));
    const pending = tools.web_search({ query: 'React docs' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toMatch(/timed out/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('formats successful results and releases its deadline', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({
      answer: 'Use state.', results: [{ title: 'React', url: 'https://react.dev', content: 'State documentation' }],
    }) });
    expect(await tools.web_search({ query: 'React docs' })).toContain('[React](https://react.dev)');
    expect(vi.getTimerCount()).toBe(0);
  });
});
