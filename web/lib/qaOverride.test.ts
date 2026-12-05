import { describe, it, expect } from 'vitest';
import {
  QA_TOKEN_MIN_LENGTH,
  isQaOverrideEnabled,
  parseQaTokens,
  isQaOverrideActive,
} from './qaOverride';

const STRONG = 'qa-supersecret-token-jojo'; // >= 16 chars

describe('QA override prod guard (B11)', () => {
  it('is enabled outside production regardless of opt-in', () => {
    expect(isQaOverrideEnabled('development', undefined)).toBe(true);
    expect(isQaOverrideEnabled('test', undefined)).toBe(true);
  });

  it('is DISABLED in production unless QA_ALLOW_IN_PROD=true', () => {
    expect(isQaOverrideEnabled('production', undefined)).toBe(false);
    expect(isQaOverrideEnabled('production', 'false')).toBe(false);
    expect(isQaOverrideEnabled('production', 'true')).toBe(true);
  });

  it('ignores tokens shorter than the minimum length', () => {
    const short = 'qa-7';
    expect(short.length).toBeLessThan(QA_TOKEN_MIN_LENGTH);
    expect(parseQaTokens(`${short},${STRONG}`)).toEqual([STRONG]);
  });

  it('parses a comma-separated list and trims whitespace', () => {
    expect(parseQaTokens(`  ${STRONG} , another-strong-token-xyz `)).toEqual([
      STRONG,
      'another-strong-token-xyz',
    ]);
  });

  it('does NOT activate in prod when only QA_TOKEN is set (the B11 hole)', () => {
    expect(
      isQaOverrideActive(STRONG, { nodeEnv: 'production', allowInProd: undefined, tokenEnv: STRONG }),
    ).toBe(false);
  });

  it('activates in prod only with both a matching strong token AND the opt-in', () => {
    expect(
      isQaOverrideActive(STRONG, { nodeEnv: 'production', allowInProd: 'true', tokenEnv: STRONG }),
    ).toBe(true);
    // wrong token still rejected
    expect(
      isQaOverrideActive('not-the-token-value', { nodeEnv: 'production', allowInProd: 'true', tokenEnv: STRONG }),
    ).toBe(false);
  });

  it('activates in dev with a matching strong token', () => {
    expect(
      isQaOverrideActive(STRONG, { nodeEnv: 'development', tokenEnv: STRONG }),
    ).toBe(true);
  });
});
