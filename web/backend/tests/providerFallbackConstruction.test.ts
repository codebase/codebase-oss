/**
 * createProviderClientWithFallback must not crash when a fallback provider in
 * the chain has no API key configured.
 *
 * The wrapper eagerly constructs every fallback client, and createProviderClient
 * throws on a missing key. A single unconfigured fallback (e.g. no
 * DEEPSEEK_API_KEY) used to take down the whole build at construction — before
 * any inference — defeating the entire point of the fallback chain. Keyless
 * fallbacks must be skipped, not fatal.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createProviderClientWithFallback } from '../agent/providers.js';

const KEYS = [
  'CODEBASE_API_KEY', 'MINIMAX_INHOUSE_API_KEY',
  'DEEPSEEK_API_KEY', 'CEREBRAS_API_KEY', 'ZHIPU_API_KEY', 'OPENAI_API_KEY',
];

describe('createProviderClientWithFallback — missing fallback keys', () => {
  let snap: Record<string, string | undefined>;
  beforeEach(() => {
    snap = {};
    for (const k of KEYS) snap[k] = process.env[k];
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (snap[k] === undefined) delete process.env[k];
      else process.env[k] = snap[k];
    }
  });

  it('does not throw when every fallback provider lacks a key', () => {
    process.env.CODEBASE_API_KEY = 'test-primary-key';
    for (const k of ['MINIMAX_INHOUSE_API_KEY', 'DEEPSEEK_API_KEY', 'CEREBRAS_API_KEY', 'ZHIPU_API_KEY', 'OPENAI_API_KEY']) {
      delete process.env[k];
    }
    let client: any;
    expect(() => { client = createProviderClientWithFallback('codebase'); }).not.toThrow();
    expect(typeof client.streamChat).toBe('function');
  });

  it('does not throw when only some fallbacks lack a key', () => {
    process.env.CODEBASE_API_KEY = 'test-primary-key';
    delete process.env.DEEPSEEK_API_KEY; // first in codebase chain — keyless
    process.env.ZHIPU_API_KEY = 'test-zhipu-key';
    expect(() => createProviderClientWithFallback('codebase')).not.toThrow();
  });
});
