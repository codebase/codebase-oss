import { describe, it, expect } from 'vitest';
import {
  SCAFFOLD_IDS,
  SCAFFOLD_TAGS,
  SCAFFOLD_LABELS,
  SCAFFOLD_TAG_LABELS,
  CANONICAL_TAGS,
  CRYPTO_FAMILY_TAGS,
  MARKETING_FAMILY_TAGS,
  SOCIAL_FAMILY_TAGS,
  MODEL_FAMILY_TAGS,
  WEB3_FAMILY_TAGS,
  GAMING_FAMILY_TAGS,
  RESERVE_FAMILY_TAGS,
  TRACKED_FLOOR_TAGS,
  canonicalizeTag,
  findScaffoldTag,
  withoutScaffoldTags,
} from './promptTagCatalog';

describe('promptTagCatalog — scaffold helpers', () => {
  it('exposes a label and a `scaffold-*` tag for every ScaffoldId', () => {
    for (const id of SCAFFOLD_IDS) {
      expect(SCAFFOLD_LABELS[id], `label for ${id}`).toBeTruthy();
      expect(SCAFFOLD_TAGS).toContain(`scaffold-${id}`);
      expect(SCAFFOLD_TAG_LABELS[`scaffold-${id}`]).toBe(SCAFFOLD_LABELS[id]);
    }
  });

  it('findScaffoldTag returns the first valid mirror tag', () => {
    expect(findScaffoldTag(['analytics', 'scaffold-vanilla', 'crypto'])).toBe(
      'scaffold-vanilla',
    );
    expect(findScaffoldTag(['scaffold-next', 'scaffold-react'])).toBe('scaffold-next');
  });

  it('findScaffoldTag returns null when no scaffold tag is present', () => {
    expect(findScaffoldTag([])).toBeNull();
    expect(findScaffoldTag(['analytics', 'crypto'])).toBeNull();
  });

  it('findScaffoldTag ignores unknown scaffold-* prefixes', () => {
    // A stale prompt carrying a retired scaffold should not render an empty pill.
    expect(findScaffoldTag(['scaffold-bun', 'analytics'])).toBeNull();
    expect(findScaffoldTag(['scaffold-bun', 'scaffold-svelte'])).toBe('scaffold-svelte');
  });

  it('withoutScaffoldTags strips every scaffold-* tag', () => {
    expect(
      withoutScaffoldTags(['analytics', 'scaffold-next', 'crypto', 'scaffold-vanilla']),
    ).toEqual(['analytics', 'crypto']);
  });

  it('withoutScaffoldTags is a pure copy — does not mutate the input', () => {
    const input = ['scaffold-next', 'analytics'];
    const out = withoutScaffoldTags(input);
    expect(input).toEqual(['scaffold-next', 'analytics']);
    expect(out).not.toBe(input);
  });
});

describe('promptTagCatalog — canonical taxonomy', () => {
  it('every family tag is included in CANONICAL_TAGS', () => {
    for (const t of [
      ...CRYPTO_FAMILY_TAGS,
      ...MARKETING_FAMILY_TAGS,
      ...SOCIAL_FAMILY_TAGS,
      ...MODEL_FAMILY_TAGS,
      ...WEB3_FAMILY_TAGS,
      ...GAMING_FAMILY_TAGS,
      ...RESERVE_FAMILY_TAGS,
      ...SCAFFOLD_TAGS,
    ]) {
      expect(CANONICAL_TAGS).toContain(t);
    }
  });

  it('TRACKED_FLOOR_TAGS covers exactly the tracked phase families', () => {
    const expected = new Set([
      ...CRYPTO_FAMILY_TAGS,
      ...MARKETING_FAMILY_TAGS,
      ...SOCIAL_FAMILY_TAGS,
      ...MODEL_FAMILY_TAGS,
      ...WEB3_FAMILY_TAGS,
      ...GAMING_FAMILY_TAGS,
      ...RESERVE_FAMILY_TAGS,
    ]);
    expect(new Set(TRACKED_FLOOR_TAGS)).toEqual(expected);
  });
});

describe('promptTagCatalog — canonicalizeTag', () => {
  it('rewrites known aliases to their canonical form', () => {
    expect(canonicalizeTag('twitter')).toBe('x-com');
    expect(canonicalizeTag('x.com')).toBe('x-com');
    expect(canonicalizeTag('x')).toBe('x-com');
    expect(canonicalizeTag('gpt')).toBe('chatgpt');
    expect(canonicalizeTag('gpt-5')).toBe('chatgpt');
    expect(canonicalizeTag('base')).toBe('base-network');
    expect(canonicalizeTag('dev-tools')).toBe('developer-tools');
  });

  it('passes unknown tags through after lowercasing + trimming', () => {
    expect(canonicalizeTag('  Analytics  ')).toBe('analytics');
    expect(canonicalizeTag('SOMETHING-NEW')).toBe('something-new');
  });

  it('is idempotent on already-canonical tags', () => {
    for (const t of TRACKED_FLOOR_TAGS) {
      expect(canonicalizeTag(t)).toBe(t);
    }
  });
});
