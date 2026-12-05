import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { canonicalFor, alternateLocalesFor } from './canonical';

describe('canonicalFor', () => {
  const originalEnv = process.env.NEXT_PUBLIC_BASE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://codebase.design';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = originalEnv;
  });

  it('returns the base URL for root path', () => {
    expect(canonicalFor('/')).toBe('https://codebase.design');
  });

  it('returns the base URL for empty path', () => {
    expect(canonicalFor('')).toBe('https://codebase.design');
  });

  it('appends leading slash when pathname omits it', () => {
    expect(canonicalFor('pricing')).toBe('https://codebase.design/pricing');
  });

  it('preserves a proper absolute path', () => {
    expect(canonicalFor('/pricing')).toBe('https://codebase.design/pricing');
  });

  it('strips a trailing slash', () => {
    expect(canonicalFor('/pricing/')).toBe('https://codebase.design/pricing');
  });

  it('strips multiple trailing slashes', () => {
    expect(canonicalFor('/pricing///')).toBe('https://codebase.design/pricing');
  });

  it('preserves nested paths', () => {
    expect(canonicalFor('/templates/stripe-checkout')).toBe(
      'https://codebase.design/templates/stripe-checkout'
    );
  });

  it('strips trailing slashes from configured base URL', () => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://staging.codebase.design/';
    expect(canonicalFor('/pricing')).toBe('https://staging.codebase.design/pricing');
  });

  it('falls back to the production base when env var is unset', () => {
    delete process.env.NEXT_PUBLIC_BASE_URL;
    expect(canonicalFor('/')).toBe('https://codebase.design');
  });

  it('falls back to the production base when env var is an encrypted placeholder', () => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://encrypted:abc123';
    expect(canonicalFor('/downloads')).toBe('https://codebase.design/downloads');
  });

  it('falls back to the production base when env var is malformed', () => {
    process.env.NEXT_PUBLIC_BASE_URL = 'not a url';
    expect(canonicalFor('/downloads')).toBe('https://codebase.design/downloads');
  });
});

describe('alternateLocalesFor', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://codebase.design';
  });

  it('returns en-US + x-default pointing at the same canonical URL', () => {
    const langs = alternateLocalesFor('/pricing');
    expect(langs['en-US']).toBe('https://codebase.design/pricing');
    expect(langs['x-default']).toBe('https://codebase.design/pricing');
  });

  it('handles the root correctly', () => {
    const langs = alternateLocalesFor('/');
    expect(langs['en-US']).toBe('https://codebase.design');
  });
});
