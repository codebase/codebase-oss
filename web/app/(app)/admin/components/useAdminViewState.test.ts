import { describe, it, expect } from 'vitest';
import { resolveParam } from './useAdminViewState';

/**
 * The boolean coercion `useAdminFlag` performs, extracted here because the
 * hook itself needs a router. A URL can carry anything in a flag slot, and
 * "?revoked=yes" must not silently read as false when the operator meant true
 * — falling back to the page default is the only safe reading.
 */
function coerceFlag(raw: string, fallback: boolean): boolean {
  return raw === '1' ? true : raw === '0' ? false : fallback;
}

const TABS = ['sites', 'prompts', 'replication'] as const;

describe('resolveParam', () => {
  it('accepts a value that is in the allowed set', () => {
    expect(resolveParam('prompts', 'sites', TABS)).toBe('prompts');
  });

  it('falls back when the param is absent', () => {
    expect(resolveParam(null, 'sites', TABS)).toBe('sites');
    expect(resolveParam(undefined, 'sites', TABS)).toBe('sites');
  });

  it('falls back on a hand-edited value rather than rendering no panel', () => {
    // A controlled <Tabs value="garbage"> shows nothing at all, so a mistyped
    // shared link would land the operator on a blank page.
    expect(resolveParam('garbage', 'sites', TABS)).toBe('sites');
    expect(resolveParam('', 'sites', TABS)).toBe('sites');
  });

  it('does not treat a prototype key as a valid option', () => {
    expect(resolveParam('constructor', 'sites', TABS)).toBe('sites');
    expect(resolveParam('toString', 'sites', TABS)).toBe('sites');
  });

  it('is case-sensitive — the URL must match the option exactly', () => {
    expect(resolveParam('PROMPTS', 'sites', TABS)).toBe('sites');
  });
});

describe('flag coercion', () => {
  it('reads the two canonical values', () => {
    expect(coerceFlag('1', false)).toBe(true);
    expect(coerceFlag('0', true)).toBe(false);
  });

  it('falls back on anything else rather than guessing', () => {
    for (const raw of ['yes', 'true', 'on', '', '2', 'null']) {
      expect(coerceFlag(raw, false)).toBe(false);
      expect(coerceFlag(raw, true)).toBe(true);
    }
  });
});
