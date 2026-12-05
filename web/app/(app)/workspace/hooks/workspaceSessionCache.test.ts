import { describe, expect, it, vi } from 'vitest';
import { persistWorkspaceSession, workspaceSessionCacheKey } from './workspaceSessionCache';

describe('workspaceSessionCache', () => {
  it('stores the active session under the route workspace ID', () => {
    const setItem = vi.fn();

    expect(persistWorkspaceSession('workspace-123', 'session-456', { setItem })).toBe(true);
    expect(setItem).toHaveBeenCalledWith(
      'codebase_projectSession_workspace-123',
      'session-456',
    );
  });

  it('does not write an incomplete mapping', () => {
    const setItem = vi.fn();

    expect(persistWorkspaceSession(null, 'session-456', { setItem })).toBe(false);
    expect(persistWorkspaceSession('workspace-123', '', { setItem })).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('treats unavailable storage as non-fatal', () => {
    const storage = {
      setItem: vi.fn(() => {
        throw new Error('storage unavailable');
      }),
    };

    expect(persistWorkspaceSession('workspace-123', 'session-456', storage)).toBe(false);
  });

  it('uses the same cache key consumed by useWebSocket', () => {
    expect(workspaceSessionCacheKey('workspace-123')).toBe(
      'codebase_projectSession_workspace-123',
    );
  });
});
