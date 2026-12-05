import { describe, expect, it } from 'vitest';

import {
  anonymousBuildIdentifier,
  anonymousIpDayIdentifier,
  freeBuildsPerIpPerDay,
  // @ts-expect-error — plain JS module
} from '../lib/anonymousBuildIdentity.js';

describe('anonymousBuildIdentifier (free-build key)', () => {
  it('is derived only from the server-signed cookie id', () => {
    const a = anonymousBuildIdentifier('cookieIdAAAAAAAAAAAAAA');
    expect(a).toMatch(/^anon_[0-9a-f]{64}$/);
    expect(anonymousBuildIdentifier('cookieIdAAAAAAAAAAAAAA')).toBe(a);
    expect(anonymousBuildIdentifier('cookieIdBBBBBBBBBBBBBB')).not.toBe(a);
  });

  it('has no key at all without a cookie, so a browser-chosen id cannot mint one', () => {
    // The old signature took (anon_* id, ip); rotating anon_* on one IP was a
    // fresh free build each time. Those inputs no longer produce a key.
    expect(anonymousBuildIdentifier(undefined)).toBeNull();
    expect(anonymousBuildIdentifier('')).toBeNull();
    expect(anonymousBuildIdentifier(null)).toBeNull();
  });
});

describe('anonymousIpDayIdentifier (per-network daily cap)', () => {
  const day = Date.UTC(2026, 8, 23, 12);

  it('is stable for an IP within a UTC day and rotates at midnight', () => {
    const a = anonymousIpDayIdentifier('203.0.113.9', day);
    expect(a).toMatch(/^ipday_[0-9a-f]{64}$/);
    expect(anonymousIpDayIdentifier('203.0.113.9', day + 60_000)).toBe(a);
    expect(anonymousIpDayIdentifier('203.0.113.9', day + 24 * 3600_000)).not.toBe(a);
    expect(anonymousIpDayIdentifier('198.51.100.4', day)).not.toBe(a);
  });

  it('never embeds the raw address', () => {
    expect(anonymousIpDayIdentifier('203.0.113.9', day)).not.toContain('203.0.113.9');
  });
});

describe('freeBuildsPerIpPerDay', () => {
  it('defaults to 2 and honours a valid override', () => {
    expect(freeBuildsPerIpPerDay({})).toBe(2);
    expect(freeBuildsPerIpPerDay({ ANON_FREE_BUILDS_PER_IP_PER_DAY: '5' })).toBe(5);
    expect(freeBuildsPerIpPerDay({ ANON_FREE_BUILDS_PER_IP_PER_DAY: '0' })).toBe(0);
    expect(freeBuildsPerIpPerDay({ ANON_FREE_BUILDS_PER_IP_PER_DAY: 'lots' })).toBe(2);
    expect(freeBuildsPerIpPerDay({ ANON_FREE_BUILDS_PER_IP_PER_DAY: '-1' })).toBe(2);
  });
});
