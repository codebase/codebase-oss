import { describe, expect, it } from 'vitest';

// @ts-expect-error - plain JS module
import {
  buildRestoredProjectCacheRecord,
  mergeSessionIdentityMetadata,
} from '../agent/sessionManager.js';

describe('session identity metadata', () => {
  it('persists the canonical fields used by disk restoration', () => {
    expect(mergeSessionIdentityMetadata({ uuid: 'old-uuid', name: 'Old name', keep: true }, {
      projectUuid: 'canonical-uuid',
      appName: 'Freelancer Command Center',
    })).toEqual({
      uuid: 'canonical-uuid',
      name: 'Freelancer Command Center',
      keep: true,
    });
  });

  it('preserves existing identity when the live session has no replacement', () => {
    expect(mergeSessionIdentityMetadata({ uuid: 'existing-uuid', name: 'Existing name' }, {}))
      .toEqual({ uuid: 'existing-uuid', name: 'Existing name' });
  });
});

describe('restored project cache ownership', () => {
  it('keeps the verified persisted owner on the project cache record', () => {
    const record = buildRestoredProjectCacheRecord({
      projectId: 'project-1',
      sessionId: 'session-1',
      userId: 'owner@example.com',
    }, {
      id: 'stale-id',
      sessionId: 'stale-session',
      userId: undefined,
      path: '/tmp/project-1',
    });

    expect(record).toMatchObject({
      id: 'project-1',
      sessionId: 'session-1',
      userId: 'owner@example.com',
      path: '/tmp/project-1',
    });
  });
});
