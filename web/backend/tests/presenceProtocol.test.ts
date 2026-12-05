/**
 * Q-55 Phase 2: Presence protocol tests
 *
 * TDD RED phase — tests for the multiplayer presence layer built on
 * top of the existing WS protocol. Covers:
 * - broadcastExcept (relay to all except sender — for cursors, typing)
 * - buildPresenceSync (snapshot of online users for new joiners)
 * - buildUserJoinedPayload / buildUserLeftPayload
 * - ClientMeta type shape
 *
 * Presence payloads expose opaque participantId values, not canonical userId
 * values, so collaborators cannot enumerate account identifiers.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  broadcastExcept,
  buildPresenceSync,
  buildUserJoinedPayload,
  buildUserLeftPayload,
} from '../ws/presence.js';

function createMockWs(readyState = 1) {
  return { readyState, send: vi.fn() };
}

// ─── broadcastExcept ──────────────────────────────────────────────

describe('broadcastExcept', () => {
  it('sends to all OPEN clients except the excluded one', () => {
    const sender = createMockWs();
    const other1 = createMockWs();
    const other2 = createMockWs();
    const clients = new Set([sender, other1, other2]);

    broadcastExcept(clients, sender, 'cursor-update', { x: 10, y: 20 });

    expect(sender.send).not.toHaveBeenCalled();
    expect(other1.send).toHaveBeenCalledOnce();
    expect(other2.send).toHaveBeenCalledOnce();

    const msg = JSON.parse(other1.send.mock.calls[0]![0]);
    expect(msg.type).toBe('cursor-update');
    expect(msg.x).toBe(10);
    expect(msg.y).toBe(20);
  });

  it('skips non-OPEN clients', () => {
    const sender = createMockWs();
    const closed = createMockWs(3);
    const open = createMockWs(1);
    const clients = new Set([sender, closed, open]);

    broadcastExcept(clients, sender, 'typing-start', { userId: 'u1' });

    expect(sender.send).not.toHaveBeenCalled();
    expect(closed.send).not.toHaveBeenCalled();
    expect(open.send).toHaveBeenCalledOnce();
  });

  it('handles empty set without throwing', () => {
    const sender = createMockWs();
    expect(() => broadcastExcept(new Set(), sender, 'test')).not.toThrow();
  });

  it('handles set containing only the sender', () => {
    const sender = createMockWs();
    broadcastExcept(new Set([sender]), sender, 'test');
    expect(sender.send).not.toHaveBeenCalled();
  });
});

// ─── buildPresenceSync ────────────────────────────────────────────

describe('buildPresenceSync', () => {
  it('returns a users array from the clientsMeta map', () => {
    const ws1 = createMockWs();
    const ws2 = createMockWs();
    const meta = new Map([
      [ws1, { userId: 'u1', participantId: 'p1', displayName: 'Josh', avatarColor: '#ef4444', role: 'owner', joinedAt: 1000, cursor: null, lastCursorAt: 0 }],
      [ws2, { userId: 'u2', participantId: 'p2', displayName: 'Swift Prism', avatarColor: '#3b82f6', role: 'editor', joinedAt: 2000, cursor: null, lastCursorAt: 0 }],
    ]);

    const sync = buildPresenceSync(meta);

    expect(sync.users).toHaveLength(2);
    expect(sync.users[0]).toEqual({
      participantId: 'p1',
      displayName: 'Josh',
      avatarColor: '#ef4444',
      role: 'owner',
      joinedAt: 1000,
      cursor: null,
    });
    expect(sync.users[1]!.participantId).toBe('p2');
    expect(sync.users[1]).not.toHaveProperty('userId');
  });

  it('returns empty users array for empty meta', () => {
    const sync = buildPresenceSync(new Map());
    expect(sync.users).toEqual([]);
  });

  it('excludes internal fields (lastCursorAt) from the payload', () => {
    const ws = createMockWs();
    const meta = new Map([
      [ws, { userId: 'u1', participantId: 'p1', displayName: 'X', avatarColor: '#000000', role: 'viewer', joinedAt: 1000, cursor: null, lastCursorAt: 9999 }],
    ]);
    const sync = buildPresenceSync(meta);
    expect(sync.users[0]).not.toHaveProperty('lastCursorAt');
  });
});

// ─── buildUserJoinedPayload ───────────────────────────────────────

describe('buildUserJoinedPayload', () => {
  it('returns the public fields for a user-joined event', () => {
    const meta = {
      userId: 'u1',
      participantId: 'p1',
      displayName: 'Swift Prism',
      avatarColor: '#ef4444',
      role: 'editor',
      joinedAt: 1000,
      cursor: null,
      lastCursorAt: 0,
    };
    const payload = buildUserJoinedPayload(meta);
    expect(payload).toEqual({
      participantId: 'p1',
      displayName: 'Swift Prism',
      avatarColor: '#ef4444',
      role: 'editor',
    });
  });
});

// ─── buildUserLeftPayload ─────────────────────────────────────────

describe('buildUserLeftPayload', () => {
  it('returns only the participantId', () => {
    const payload = buildUserLeftPayload('p1');
    expect(payload).toEqual({ participantId: 'p1' });
  });
});
