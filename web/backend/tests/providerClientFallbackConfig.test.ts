import { afterEach, describe, expect, it } from 'vitest';

import { createProviderClientWithFallback } from '../agent/providers.js';

const original = {
  codebase: process.env.CODEBASE_API_KEY,
  fireworks: process.env.FIREWORKS_API_KEY,
  moonshot: process.env.MOONSHOT_API_KEY,
};

afterEach(() => {
  for (const [name, value] of Object.entries({
    CODEBASE_API_KEY: original.codebase,
    FIREWORKS_API_KEY: original.fireworks,
    MOONSHOT_API_KEY: original.moonshot,
  })) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('configured provider fallbacks', () => {
  it('does not reject Codebase Auto when an earlier fallback has no key', () => {
    process.env.CODEBASE_API_KEY = 'test-codebase-key';
    delete process.env.FIREWORKS_API_KEY;
    process.env.MOONSHOT_API_KEY = 'test-moonshot-key';

    expect(() => createProviderClientWithFallback('codebase')).not.toThrow();
  });
});
