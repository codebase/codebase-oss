/**
 * @vitest-environment jsdom
 */
/**
 * Q-55: usePresence hook tests
 */
import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { usePresence } from '../(app)/workspace/hooks/usePresence';

describe('usePresence', () => {
  it('starts with empty state', () => {
    const { result } = renderHook(() => usePresence());
    expect(result.current.users).toEqual([]);
    expect(result.current.typingUserIds.size).toBe(0);
    expect(result.current.peerMessages).toEqual([]);
  });

  it('handlePresenceSync sets the users list', () => {
    const { result } = renderHook(() => usePresence());
    act(() => {
      result.current.handlePresenceSync({
        users: [
          { userId: 'u1', displayName: 'Josh', avatarColor: '#ef4444', role: 'owner', joinedAt: 1000, cursor: null },
          { userId: 'u2', displayName: 'Swift Prism', avatarColor: '#3b82f6', role: 'editor', joinedAt: 2000, cursor: null },
        ],
      });
    });
    expect(result.current.users).toHaveLength(2);
    expect(result.current.users[0]!.displayName).toBe('Josh');
  });

  it('handleUserJoined adds a user, handleUserLeft removes them', () => {
    const { result } = renderHook(() => usePresence());
    act(() => {
      result.current.handleUserJoined({
        userId: 'u1', displayName: 'Alice', avatarColor: '#ef4444', role: 'editor', joinedAt: 1000, cursor: null,
      });
    });
    expect(result.current.users).toHaveLength(1);

    act(() => {
      result.current.handleUserLeft({ userId: 'u1' });
    });
    expect(result.current.users).toHaveLength(0);
  });

  it('handleUserJoined deduplicates on reconnect', () => {
    const { result } = renderHook(() => usePresence());
    act(() => {
      result.current.handleUserJoined({ userId: 'u1', displayName: 'A', avatarColor: '#000', role: 'editor', joinedAt: 1, cursor: null });
      result.current.handleUserJoined({ userId: 'u1', displayName: 'A', avatarColor: '#000', role: 'editor', joinedAt: 2, cursor: null });
    });
    expect(result.current.users).toHaveLength(1);
  });

  it('handleTypingStart/Stop manages typing set', () => {
    const { result } = renderHook(() => usePresence());
    act(() => result.current.handleTypingStart({ userId: 'u1' }));
    expect(result.current.typingUserIds.has('u1')).toBe(true);

    act(() => result.current.handleTypingStop({ userId: 'u1' }));
    expect(result.current.typingUserIds.has('u1')).toBe(false);
  });

  it('handleCursorUpdate updates a user cursor position', () => {
    const { result } = renderHook(() => usePresence());
    act(() => {
      result.current.handlePresenceSync({
        users: [{ userId: 'u1', displayName: 'A', avatarColor: '#000', role: 'editor', joinedAt: 1, cursor: null }],
      });
    });
    act(() => {
      result.current.handleCursorUpdate({ userId: 'u1', x: 50, y: 75, view: 'preview' });
    });
    expect(result.current.users[0]!.cursor).toEqual({ x: 50, y: 75, view: 'preview' });
  });

  it('handlePeerMessage appends to chat', () => {
    const { result } = renderHook(() => usePresence());
    act(() => {
      result.current.handlePeerMessage({
        userId: 'u1', displayName: 'Josh', avatarColor: '#ef4444', content: 'Hello!', timestamp: 1000,
      });
    });
    expect(result.current.peerMessages).toHaveLength(1);
    expect(result.current.peerMessages[0]!.content).toBe('Hello!');
  });

  it('handleFileLock/Unlock manages locks', () => {
    const { result } = renderHook(() => usePresence());
    act(() => {
      result.current.handleFileLock({ userId: 'u1', displayName: 'Alice', file: 'App.tsx' });
    });
    expect(result.current.fileLocks.get('App.tsx')?.userId).toBe('u1');

    act(() => {
      result.current.handleFileUnlock({ userId: 'u1' });
    });
    expect(result.current.fileLocks.size).toBe(0);
  });

  it('handleUserLeft clears typing and file locks for that user', () => {
    const { result } = renderHook(() => usePresence());
    act(() => {
      result.current.handleUserJoined({ userId: 'u1', displayName: 'A', avatarColor: '#000', role: 'editor', joinedAt: 1, cursor: null });
      result.current.handleTypingStart({ userId: 'u1' });
      result.current.handleFileLock({ userId: 'u1', displayName: 'A', file: 'x.ts' });
    });
    expect(result.current.typingUserIds.has('u1')).toBe(true);
    expect(result.current.fileLocks.size).toBe(1);

    act(() => result.current.handleUserLeft({ userId: 'u1' }));
    expect(result.current.typingUserIds.has('u1')).toBe(false);
    expect(result.current.fileLocks.size).toBe(0);
  });
});
