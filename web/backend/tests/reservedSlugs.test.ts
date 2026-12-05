import { describe, expect, it } from 'vitest';
// @ts-expect-error JS module without types
import { RESERVED_SLUGS as routeList, isReservedSlug as routeCheck } from '../lib/reservedSlugs.js';
import { RESERVED_SLUGS as convexList, isReservedSlug as convexCheck } from '../../convex/reservedSlugs';

describe('reserved vanity slugs', () => {
  it('keeps the route and Convex lists identical', () => {
    expect([...routeList]).toEqual([...convexList]);
  });

  it.each([
    'www', 'api', 'app', 'sites', 'cdn', 'mail', 'admin', 'assets', 'static', 'status', 'docs', 'preview',
    'WWW', 'deadbeef', '0123abcd',
  ])('reserves %s in both copies', (slug) => {
    expect(routeCheck(slug)).toBe(true);
    expect(convexCheck(slug)).toBe(true);
  });

  it.each(['my-app', 'deadbeefs', 'deadbee', 'zzzzzzzz', 'apis'])('allows %s in both copies', (slug) => {
    expect(routeCheck(slug)).toBe(false);
    expect(convexCheck(slug)).toBe(false);
  });
});
