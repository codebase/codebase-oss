import { describe, expect, it } from 'vitest';

// @ts-ignore — JS module without type declarations
import {
  createStreamOptions,
  cloneStreamOptions,
  patchStreamOptions,
  STREAM_OPTIONS_DEFAULTS,
} from '../agent/streamOptions.js';

describe('createStreamOptions', () => {
  it('returns the defaults when called with no args', () => {
    const opts = createStreamOptions();
    expect(opts.timeoutMs).toBe(STREAM_OPTIONS_DEFAULTS.timeoutMs);
    expect(opts.maxRetries).toBe(STREAM_OPTIONS_DEFAULTS.maxRetries);
    expect(opts.idleTimeoutMs).toBe(STREAM_OPTIONS_DEFAULTS.idleTimeoutMs);
    expect(opts.headers).toEqual({});
    expect(opts.metadata).toEqual({});
    expect(opts.cacheRetention).toBe('auto');
  });

  it('clamps unsafe values back to defaults', () => {
    const opts = createStreamOptions({
      timeoutMs: -1,
      maxRetries: 999,
      maxRetryDelayMs: 0,
      idleTimeoutMs: NaN,
      cacheRetention: 'invalid' as unknown as 'auto',
    });
    expect(opts.timeoutMs).toBe(STREAM_OPTIONS_DEFAULTS.timeoutMs);
    expect(opts.maxRetries).toBe(10); // capped, not the silly input
    expect(opts.maxRetryDelayMs).toBe(STREAM_OPTIONS_DEFAULTS.maxRetryDelayMs);
    expect(opts.idleTimeoutMs).toBe(STREAM_OPTIONS_DEFAULTS.idleTimeoutMs);
    expect(opts.cacheRetention).toBe('auto');
  });

  it('shallow-copies headers + metadata so mutation cannot leak back', () => {
    const headers = { Authorization: 'Bearer x' };
    const opts = createStreamOptions({ headers });
    opts.headers['X-Tag'] = '1';
    expect(headers).toEqual({ Authorization: 'Bearer x' });
  });
});

describe('cloneStreamOptions', () => {
  it('produces an independent copy', () => {
    const orig = createStreamOptions({ headers: { A: '1' }, metadata: { build: 'x' } });
    const cloned = cloneStreamOptions(orig);
    cloned.headers.B = '2';
    cloned.metadata.build = 'y';
    expect(orig.headers).toEqual({ A: '1' });
    expect(orig.metadata).toEqual({ build: 'x' });
  });

  it('handles null input by returning defaults', () => {
    // @ts-ignore — testing runtime guard
    const cloned = cloneStreamOptions(null);
    expect(cloned.timeoutMs).toBe(STREAM_OPTIONS_DEFAULTS.timeoutMs);
  });
});

describe('patchStreamOptions', () => {
  it('merges scalar fields without mutating the base', () => {
    const base = createStreamOptions({ timeoutMs: 60_000 });
    const next = patchStreamOptions(base, { timeoutMs: 90_000 });
    expect(base.timeoutMs).toBe(60_000);
    expect(next.timeoutMs).toBe(90_000);
  });

  it('merges headers key-by-key', () => {
    const base = createStreamOptions({ headers: { A: '1', B: '2' } });
    const next = patchStreamOptions(base, { headers: { B: '3', C: '4' } });
    expect(next.headers).toEqual({ A: '1', B: '3', C: '4' });
    expect(base.headers).toEqual({ A: '1', B: '2' });
  });

  it('treats `undefined` header values as deletes', () => {
    const base = createStreamOptions({ headers: { A: '1', B: '2' } });
    const next = patchStreamOptions(base, { headers: { B: undefined } });
    expect(next.headers).toEqual({ A: '1' });
  });

  it('clears all headers when patch.headers is null', () => {
    const base = createStreamOptions({ headers: { A: '1' } });
    // @ts-ignore — testing the null-clears behaviour
    const next = patchStreamOptions(base, { headers: null });
    expect(next.headers).toEqual({});
  });

  it('ignores unsafe cacheRetention values', () => {
    const base = createStreamOptions({ cacheRetention: 'long' });
    // @ts-ignore
    const next = patchStreamOptions(base, { cacheRetention: 'bogus' });
    expect(next.cacheRetention).toBe('long');
  });
});
