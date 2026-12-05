/**
 * Q-55: Session activity log tests
 */
import { describe, it, expect } from 'vitest';
import { testAnon } from './auth.helpers';
import { api } from '../_generated/api';

describe('sessionActivity', () => {
  it('appends an activity entry and retrieves it by session', async () => {
    const t = testAnon();
    await t.mutation(api.sessionActivity.append, {
      sessionId: 's-1',
      userId: 'u-1',
      displayName: 'Josh',
      action: 'joined',
      timestamp: 1000,
    });
    await t.mutation(api.sessionActivity.append, {
      sessionId: 's-1',
      userId: 'u-2',
      displayName: 'Swift Prism',
      action: 'prompt',
      detail: 'Build a login page',
      timestamp: 2000,
    });
    const entries = await t.query(api.sessionActivity.listBySession, { sessionId: 's-1' });
    expect(entries).toHaveLength(2);
    expect(entries[0].action).toBe('joined');
    expect(entries[1].action).toBe('prompt');
    expect(entries[1].detail).toBe('Build a login page');
  });

  it('returns empty array for unknown session', async () => {
    const t = testAnon();
    const entries = await t.query(api.sessionActivity.listBySession, { sessionId: 'unknown' });
    expect(entries).toEqual([]);
  });
});
