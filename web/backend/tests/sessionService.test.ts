/**
 * Session Service — Unit Tests (Convex-only)
 *
 * Tests session persistence via Convex and error handling.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mock setup ──────────────────────────────────────────────────────

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: {
    sessions: {
      save: 'sessions.save',
      listByUser: 'sessions.listByUser',
      get: 'sessions.get',
      updateBuildLog: 'sessions.updateBuildLog',
      remove: 'sessions.remove',
    },
  },
}));

vi.mock('../services/projectService.js', () => ({
  projectService: {
    toRelativePath: vi.fn((p: string) => p || ''),
  },
}));

// ─── Import SUT ──────────────────────────────────────────────────────

import {
  saveSession,
  getUserSessions,
  getSession,
  deleteSession,
  updateSessionBuildLog,
} from '../services/sessionService.js';

// ─── Helpers ─────────────────────────────────────────────────────────

const CONVEX_SESSION = {
  _id: 'convex-id-1',
  sessionId: 'sess-1',
  userId: 'user-1',
  name: 'Test Session',
  messages: [{ role: 'user', content: 'hello' }],
  projectId: 'proj-1',
  model: 'MiniMax-M2.7',
  projectPath: '/path/to/project',
  buildLogEntries: [],
  toolExecutionLog: [],
  lastActivity: Date.now(),
};

// ─── Tests ───────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────────────────────────────
// saveSession
// ─────────────────────────────────────────────────────────────────────

describe('saveSession', () => {
  it('should save via Convex mutation and return result', async () => {
    mockConvexMutation.mockResolvedValueOnce('convex-id-123');

    const result = await saveSession({
      userId: 'user-1',
      sessionId: 'sess-1',
      name: 'Test Session',
      messages: [{ role: 'user', content: 'hello' }],
      projectId: 'proj-1',
      model: 'MiniMax-M2.7',
    });

    expect(result.sessionId).toBe('sess-1');
    expect(result.$id).toBe('convex-id-123');
    expect(mockConvexMutation).toHaveBeenCalledWith(
      'sessions.save',
      expect.objectContaining({ userId: 'user-1', sessionId: 'sess-1' }),
    );
  });

  it('should use default name when name is not provided', async () => {
    mockConvexMutation.mockResolvedValueOnce('convex-id-123');

    const result = await saveSession({
      userId: 'user-1',
      sessionId: 'sess-1',
      messages: [],
    });

    expect(result.name).toContain('Session');
  });

  it('should return normalized result shape', async () => {
    mockConvexMutation.mockResolvedValueOnce('convex-id-123');

    const result = await saveSession({
      userId: 'user-1',
      sessionId: 'sess-1',
      messages: [],
    });

    expect(result).toHaveProperty('$id');
    expect(result).toHaveProperty('sessionId');
    expect(result).toHaveProperty('name');
    expect(result).toHaveProperty('$createdAt');
    expect(result).toHaveProperty('$updatedAt');
  });

  it('should throw when Convex is unavailable', async () => {
    // Mock getApi() returning null by making the import fail
    mockConvexMutation.mockRejectedValueOnce(new Error('Convex unavailable'));

    await expect(saveSession({
      userId: 'user-1',
      sessionId: 'sess-1',
      messages: [],
    })).rejects.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────────────
// getUserSessions
// ─────────────────────────────────────────────────────────────────────

describe('getUserSessions', () => {
  it('should return sessions from Convex', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      { ...CONVEX_SESSION, sessionId: 'sess-1' },
      { ...CONVEX_SESSION, sessionId: 'sess-2' },
    ]);

    const result = await getUserSessions('user-1');

    expect(result).toHaveLength(2);
    expect(result[0].sessionId).toBe('sess-1');
    expect(result[1].sessionId).toBe('sess-2');
  });

  it('should return normalized shape with correct fields', async () => {
    mockConvexQuery.mockResolvedValueOnce([CONVEX_SESSION]);

    const result = await getUserSessions('user-1');

    expect(result[0]).toHaveProperty('id');
    expect(result[0]).toHaveProperty('sessionId');
    expect(result[0]).toHaveProperty('name');
    expect(result[0]).toHaveProperty('messages');
    expect(result[0]).toHaveProperty('projectId');
    expect(result[0]).toHaveProperty('model');
    expect(result[0]).toHaveProperty('createdAt');
    expect(result[0]).toHaveProperty('updatedAt');
  });

  it('should handle empty results', async () => {
    mockConvexQuery.mockResolvedValueOnce([]);

    const result = await getUserSessions('user-1');
    expect(result).toEqual([]);
  });

  it('should handle null results', async () => {
    mockConvexQuery.mockResolvedValueOnce(null);

    const result = await getUserSessions('user-1');
    expect(result).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────
// getSession
// ─────────────────────────────────────────────────────────────────────

describe('getSession', () => {
  it('should return session from Convex with all fields', async () => {
    mockConvexQuery.mockResolvedValueOnce(CONVEX_SESSION);

    const result = await getSession('user-1', 'sess-1');

    expect(result).not.toBeNull();
    expect(result!.sessionId).toBe('sess-1');
    expect(result!.messages).toEqual([{ role: 'user', content: 'hello' }]);
    expect(result!.buildLogEntries).toEqual([]);
    expect(result!.toolExecutionLog).toEqual([]);
  });

  it('should return null when session not found', async () => {
    mockConvexQuery.mockResolvedValueOnce(null);

    const result = await getSession('user-1', 'nonexistent');

    expect(result).toBeNull();
  });

  it('should return null when the resolved session belongs to another user', async () => {
    mockConvexQuery.mockResolvedValueOnce({ ...CONVEX_SESSION, userId: 'other-user' });

    expect(await getSession('user-1', 'sess-1')).toBeNull();
  });

  it('should return session with all normalized fields', async () => {
    mockConvexQuery.mockResolvedValueOnce(CONVEX_SESSION);

    const result = await getSession('user-1', 'sess-1');

    expect(result).toHaveProperty('id');
    expect(result).toHaveProperty('sessionId');
    expect(result).toHaveProperty('name');
    expect(result).toHaveProperty('messages');
    expect(result).toHaveProperty('projectId');
    expect(result).toHaveProperty('model');
    expect(result).toHaveProperty('projectPath');
    expect(result).toHaveProperty('buildLogEntries');
    expect(result).toHaveProperty('toolExecutionLog');
    expect(result).toHaveProperty('createdAt');
    expect(result).toHaveProperty('updatedAt');
  });
});

describe('updateSessionBuildLog', () => {
  it('persists the verified owner and bounded timeline through Convex', async () => {
    mockConvexMutation.mockResolvedValueOnce(true);

    const updated = await updateSessionBuildLog('user-1', 'sess-1', {
      buildLogEntries: [{ message: 'Build complete' }],
      toolExecutionLog: [{ tool: 'write_file' }],
    });

    expect(updated).toBe(true);
    expect(mockConvexMutation).toHaveBeenCalledWith('sessions.updateBuildLog', {
      userId: 'user-1',
      sessionId: 'sess-1',
      buildLogEntries: [{ message: 'Build complete' }],
      toolExecutionLog: [{ tool: 'write_file' }],
    });
  });
});

// ─────────────────────────────────────────────────────────────────────
// deleteSession
// ─────────────────────────────────────────────────────────────────────

describe('deleteSession', () => {
  it('should delete from Convex and return true', async () => {
    mockConvexMutation.mockResolvedValueOnce(undefined);

    const result = await deleteSession('user-1', 'sess-1');

    expect(result).toBe(true);
    expect(mockConvexMutation).toHaveBeenCalledWith(
      'sessions.remove',
      { sessionId: 'sess-1', userId: 'user-1' },
    );
  });

  it('should return false when Convex delete fails', async () => {
    mockConvexMutation.mockRejectedValueOnce(new Error('Convex error'));

    const result = await deleteSession('user-1', 'sess-1');

    expect(result).toBe(false);
  });
});
