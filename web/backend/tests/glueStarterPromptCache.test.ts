import { beforeEach, describe, expect, it } from 'vitest';

import {
  STARTER_PROMPT_CACHE_MAX,
  clearStarterPromptCache,
  normalizeStarterScaffold,
  starterPromptCacheGet,
  starterPromptCacheKey,
  starterPromptCacheSet,
  starterPromptCacheSize,
  // @ts-expect-error — plain JS module
} from '../routes/glue.js';

describe('starter-prompt scaffold validation', () => {
  it('keeps catalog scaffold ids', () => {
    expect(normalizeStarterScaffold('scaffold-react')).toBe('scaffold-react');
    expect(normalizeStarterScaffold('scaffold-next')).toBe('scaffold-next');
  });

  it('collapses unknown or hostile values to the generic bucket', () => {
    for (const raw of ['nope', `x${'a'.repeat(500)}`, 'constructor', '__proto__', undefined, ['scaffold-react'], 42]) {
      expect(normalizeStarterScaffold(raw)).toBe('');
    }
    expect(starterPromptCacheKey(normalizeStarterScaffold('random-1'), 4))
      .toBe(starterPromptCacheKey(normalizeStarterScaffold('random-2'), 4));
  });
});

describe('starter-prompt cache bound', () => {
  beforeEach(() => clearStarterPromptCache());

  it('never grows past its cap and evicts the least recently used key', () => {
    starterPromptCacheSet('first', { prompts: ['a'], cachedAt: Date.now() });
    for (let i = 0; i < STARTER_PROMPT_CACHE_MAX * 3; i += 1) {
      starterPromptCacheSet(`k${i}`, { prompts: ['x'], cachedAt: Date.now() });
      if (i === 0) expect(starterPromptCacheGet('first')).not.toBeNull();
    }
    expect(starterPromptCacheSize()).toBe(STARTER_PROMPT_CACHE_MAX);
    expect(starterPromptCacheGet('first')).toBeNull();
  });

  it('drops expired entries on read', () => {
    starterPromptCacheSet('old', { prompts: ['a'], cachedAt: 0 });
    expect(starterPromptCacheGet('old')).toBeNull();
    expect(starterPromptCacheSize()).toBe(0);
  });
});
