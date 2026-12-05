/**
 * Q-16 — provider fallback switches only between turns.
 *
 * A provider that dies before its first token hands the turn to the next
 * provider with the original messages. A provider that dies mid-turn emits a
 * reset marker (the consumer drops the half-streamed text and tool calls)
 * and the turn restarts cleanly; it is never resumed on another model.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  TURN_RESET_CHUNK,
  isTurnResetChunk,
  streamChatWithFallback,
  summarizeProviderFallbackError,
} from '../agent/providerFallback.js';

function makeChunk(text: string) {
  return {
    choices: [{ delta: { content: text } }],
  };
}

describe('streamChatWithFallback', () => {
  it('bounds and strips HTML from durable fallback errors', () => {
    const error = new Error(`<html><head><title>502: Bad gateway</title></head><body>${'down '.repeat(300)}</body></html>`);
    const summary = summarizeProviderFallbackError(error);
    expect(summary).toContain('502: Bad gateway');
    expect(summary).not.toContain('<html>');
    expect(summary.length).toBeLessThanOrEqual(500);
  });

  it('reports the actual fallback model for routing provenance', async () => {
    const onFallback = vi.fn();
    const onProviderError = vi.fn();
    const primary = {
      streamChat: async function* () {
        throw Object.assign(new Error('primary down'), { status: 503 });
      },
    };
    const fallback = {
      model: 'fallback-model',
      streamChat: async function* () {
        yield makeChunk('done');
      },
    };

    for await (const _ of streamChatWithFallback(
      { model: 'primary-model', messages: [] },
      primary,
      [{ ...fallback, provider: 'fallback-provider' }],
      { onFallback, onProviderError, primaryProvider: 'primary-provider' },
    )) {
      // consume
    }

    expect(onFallback).toHaveBeenCalledWith({
      fromModel: 'primary-model',
      toModel: 'fallback-model',
      error: 'primary down',
    });
    expect(onProviderError).toHaveBeenCalledWith({
      provider: 'primary-provider',
      model: 'primary-model',
      error: expect.objectContaining({ message: 'primary down' }),
    });
  });

  it('yields chunks straight through when primary completes successfully', async () => {
    const primary = vi.fn(async function* () {
      yield makeChunk('Hello ');
      yield makeChunk('world');
    });
    const fallback = vi.fn(async function* () {
      yield makeChunk('SHOULD NOT RUN');
    });

    const out: string[] = [];
    for await (const chunk of streamChatWithFallback(
      { model: 'm', messages: [{ role: 'user', content: 'hi' }] },
      { streamChat: primary },
      [{ streamChat: fallback, model: 'm2' }],
    )) {
      out.push(chunk.choices[0].delta.content ?? '');
    }
    expect(out).toEqual(['Hello ', 'world']);
    expect(primary).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('switches providers before the first token with the original messages', async () => {
    const primary = vi.fn(async function* () {
      yield { choices: [{ delta: { role: 'assistant' } }] };
      throw new Error('fetch failed');
    });
    let seen: any = null;
    const fallback = vi.fn(async function* (params: any) {
      seen = params;
      yield makeChunk('fresh answer');
    });
    const original = [{ role: 'user', content: 'q' }];
    const chunks: any[] = [];
    for await (const chunk of streamChatWithFallback(
      { model: 'm1', messages: original },
      { streamChat: primary },
      [{ streamChat: fallback, model: 'm2' }],
    )) {
      chunks.push(chunk);
    }
    expect(chunks.some(isTurnResetChunk)).toBe(false);
    expect(seen.messages).toBe(original);
    expect(seen.model).toBe('m2');
    expect(primary).toHaveBeenCalledTimes(1);
  });

  it('restarts a turn that failed mid-stream on the same provider, after a reset', async () => {
    let calls = 0;
    const primary = vi.fn(async function* () {
      calls += 1;
      yield makeChunk('Partial ');
      yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'write_file', arguments: '{"pa' } }] } }] };
      if (calls === 1) throw new Error('fetch failed');
      yield makeChunk('complete');
    });
    const fallback = vi.fn(async function* () {
      yield makeChunk('SHOULD NOT RUN');
    });
    const original = [{ role: 'user', content: 'q' }];
    const chunks: any[] = [];
    for await (const chunk of streamChatWithFallback(
      { model: 'm1', messages: original },
      { streamChat: primary },
      [{ streamChat: fallback, model: 'm2' }],
    )) {
      chunks.push(chunk);
    }
    const resetAt = chunks.findIndex(isTurnResetChunk);
    expect(resetAt).toBe(2);
    expect(chunks[resetAt]).toBe(TURN_RESET_CHUNK);
    expect(primary).toHaveBeenCalledTimes(2);
    expect((primary.mock.calls[1] as any)[0].messages).toBe(original);
    expect(fallback).not.toHaveBeenCalled();
    const after = chunks.slice(resetAt + 1).map((c) => c.choices?.[0]?.delta?.content ?? '').join('');
    expect(after).toBe('Partial complete');
  });

  it('never sends a resume cue to another model', async () => {
    const primary = vi.fn(async function* () {
      yield makeChunk('A');
      throw new Error('fetch failed');
    });
    const mid = vi.fn(async function* () {
      yield makeChunk('B');
      throw new Error('fetch failed');
    });
    const final = vi.fn(async function* () {
      yield makeChunk('C');
    });

    const original = [{ role: 'user', content: 'q' }];
    const chunks: any[] = [];
    for await (const chunk of streamChatWithFallback(
      { model: 'm1', messages: original },
      { streamChat: primary },
      [
        { streamChat: mid, model: 'm2' },
        { streamChat: final, model: 'm3' },
      ],
    )) {
      chunks.push(chunk);
    }
    // Each provider gets one clean restart after a mid-turn failure.
    expect(primary).toHaveBeenCalledTimes(2);
    expect(mid).toHaveBeenCalledTimes(2);
    expect(final).toHaveBeenCalledTimes(1);
    for (const call of [...mid.mock.calls, ...final.mock.calls]) {
      expect((call as any)[0].messages).toBe(original);
    }
    const lastReset = chunks.map(isTurnResetChunk).lastIndexOf(true);
    expect(chunks.slice(lastReset + 1).map((c) => c.choices[0].delta.content).join('')).toBe('C');
  });

  it('re-throws the original error if every fallback also fails', async () => {
    const err = new Error('fetch failed');
    const primary = async function* () {
      yield makeChunk('x');
      throw err;
    };
    const fallback = async function* () {
      throw new Error('also dead');
    };

    const consume = async () => {
      const out: string[] = [];
      for await (const c of streamChatWithFallback(
        { model: 'm1', messages: [{ role: 'user', content: 'q' }] },
        { streamChat: primary },
        [{ streamChat: fallback, model: 'm2' }],
      )) {
        if (isTurnResetChunk(c)) continue;
        out.push(c.choices[0].delta.content ?? '');
      }
      return out;
    };

    await expect(consume()).rejects.toThrow('fetch failed');
  });

  it('never triggers fallback on AbortError', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const primary = async function* () {
      yield makeChunk('x');
      throw abort;
    };
    const fallback = vi.fn(async function* () {
      yield makeChunk('SHOULD NOT RUN');
    });

    const consume = async () => {
      for await (const _ of streamChatWithFallback(
        { model: 'm1', messages: [{ role: 'user', content: 'q' }] },
        { streamChat: primary },
        [{ streamChat: fallback, model: 'm2' }],
      )) {
        // drain
      }
    };

    await expect(consume()).rejects.toThrow(/aborted/);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('fails over an explicitly retryable in-house auth failure', async () => {
    const primary = async function* () {
      throw Object.assign(new Error('stale in-house routing key'), {
        statusCode: 401,
        retryable: true,
      });
    };
    const fallback = vi.fn(async function* () {
      yield makeChunk('built by fallback');
    });

    const out: string[] = [];
    for await (const chunk of streamChatWithFallback(
      { model: 'd4f', messages: [{ role: 'user', content: 'build' }] },
      { streamChat: primary },
      [{ streamChat: fallback, model: 'kimi-k2.7-code' }],
    )) {
      out.push(chunk.choices[0].delta.content ?? '');
    }

    expect(out).toEqual(['built by fallback']);
    expect(fallback).toHaveBeenCalledOnce();
  });

  it('does not fail over a normal third-party auth failure', async () => {
    const primary = async function* () {
      throw Object.assign(new Error('bad provider key'), {
        statusCode: 401,
        retryable: false,
      });
    };
    const fallback = vi.fn(async function* () {
      yield makeChunk('SHOULD NOT RUN');
    });

    const consume = async () => {
      for await (const _ of streamChatWithFallback(
        { model: 'third-party', messages: [{ role: 'user', content: 'build' }] },
        { streamChat: primary },
        [{ streamChat: fallback, model: 'fallback' }],
      )) {
        // drain
      }
    };

    await expect(consume()).rejects.toThrow('bad provider key');
    expect(fallback).not.toHaveBeenCalled();
  });

  it('tags each usage chunk with the model that actually served it', async () => {
    const primary = async function* () {
      throw Object.assign(new Error('primary down'), { status: 503 });
    };
    const fallback = async function* () {
      yield makeChunk('ok');
      yield { choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } };
    };
    const usage: any[] = [];
    for await (const chunk of streamChatWithFallback(
      { model: 'primary-model', messages: [] },
      { streamChat: primary },
      [{ streamChat: fallback, model: 'fallback-model', provider: 'fb' }],
    )) {
      if (chunk.usage) usage.push(chunk);
    }
    expect(usage).toHaveLength(1);
    expect(usage[0].servedModel).toBe('fallback-model');
  });

  it.each([false, true])('awaits admission before starting a fallback (primary unavailable=%s)', async (unavailable) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const beforeFallback = vi.fn(() => gate);
    const primary = vi.fn(async function* () { throw new Error('down'); });
    const fallback = vi.fn(async function* () { yield makeChunk('ok'); });
    const stream = streamChatWithFallback({ model: 'primary-model', messages: [] }, { streamChat: primary },
      [{ model: 'fallback-model', provider: 'fb', streamChat: fallback }], {
        primaryProvider: 'primary', isProviderUnavailable: (provider: string) => unavailable && provider === 'primary', beforeFallback,
      });
    const first = stream.next();
    await vi.waitFor(() => expect(beforeFallback).toHaveBeenCalledTimes(1));
    expect(fallback).not.toHaveBeenCalled();
    release();
    expect((await first).value).toMatchObject(makeChunk('ok'));
    await stream.return(undefined);
    expect(primary).toHaveBeenCalledTimes(unavailable ? 0 : 1);
  });

  it('does not start a fallback when its admission check rejects', async () => {
    const fallback = vi.fn(async function* () { yield makeChunk('no'); });
    const stream = streamChatWithFallback({ model: 'primary', messages: [] }, {
      streamChat: async function* () { throw new Error('down'); },
    }, [{ model: 'fallback', streamChat: fallback }], {
      beforeFallback: async () => { throw new Error('not allowed'); },
    });
    await expect(stream.next()).rejects.toThrow('not allowed');
    expect(fallback).not.toHaveBeenCalled();
  });
});
