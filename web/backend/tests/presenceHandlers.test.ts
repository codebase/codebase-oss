/**
 * Q-55 Phase 3: Typing indicator + build attribution handler tests
 *
 * Tests the message handler logic for typing relay and build
 * attribution tagging. These are integration-level tests that
 * verify the handler dispatches the correct WS events.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexMutation: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexMutation: mocks.convexMutation,
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: {
    peerMessages: {
      send: 'peerMessages.send',
    },
    sessionActivity: {
      append: 'sessionActivity.append',
    },
  },
  internal: {
    annotations: {
      create: 'internal.annotations.create',
    },
  },
}));

import {
  handleAnnotationCreate,
  handleTypingMessage,
  handleCursorMove,
  handlePeerChat,
} from '../ws/presenceHandlers.js';

function createMockWs(readyState = 1) {
  return { readyState, send: vi.fn() };
}

function createMockSession() {
  const owner = createMockWs();
  const guest = createMockWs();
  return {
    wsClients: new Set([owner, guest]),
    wsClientsMeta: new Map([
      [owner, { userId: 'u-owner', displayName: 'Josh', avatarColor: '#ef4444', role: 'owner', joinedAt: 1000, cursor: null, lastCursorAt: 0 }],
      [guest, { userId: 'u-guest', displayName: 'Swift Prism', avatarColor: '#3b82f6', role: 'editor', joinedAt: 2000, cursor: null, lastCursorAt: 0 }],
    ]),
    owner,
    guest,
  };
}

beforeEach(() => {
  mocks.convexMutation.mockReset();
  mocks.convexMutation.mockResolvedValue(null);
});

// ─── handleTypingMessage ──────────────────────────────────────────

describe('handleTypingMessage', () => {
  it('broadcasts typing-start to all clients except sender when active=true', () => {
    const { wsClients, wsClientsMeta, owner, guest } = createMockSession();
    handleTypingMessage(owner, { active: true }, wsClients, wsClientsMeta);

    // Owner should NOT receive their own typing event
    expect(owner.send).not.toHaveBeenCalled();
    // Guest should see typing-start
    expect(guest.send).toHaveBeenCalledOnce();
    const msg = JSON.parse(guest.send.mock.calls[0]![0]);
    expect(msg.type).toBe('typing-start');
    expect(msg.userId).toBe('u-owner');
    expect(msg.displayName).toBe('Josh');
  });

  it('broadcasts typing-stop when active=false', () => {
    const { wsClients, wsClientsMeta, owner, guest } = createMockSession();
    handleTypingMessage(owner, { active: false }, wsClients, wsClientsMeta);

    const msg = JSON.parse(guest.send.mock.calls[0]![0]);
    expect(msg.type).toBe('typing-stop');
    expect(msg.userId).toBe('u-owner');
    expect(msg).not.toHaveProperty('displayName');
  });

  it('does nothing if sender is not in clientsMeta', () => {
    const { wsClients, wsClientsMeta } = createMockSession();
    const unknown = createMockWs();
    handleTypingMessage(unknown, { active: true }, wsClients, wsClientsMeta);
    // No crash, no sends
  });
});

// ─── handleCursorMove ─────────────────────────────────────────────

describe('handleCursorMove', () => {
  it('relays cursor-update to all except sender with userId', () => {
    const { wsClients, wsClientsMeta, owner, guest } = createMockSession();
    handleCursorMove(guest, { x: 50, y: 30, view: 'preview' }, wsClients, wsClientsMeta);

    expect(guest.send).not.toHaveBeenCalled();
    expect(owner.send).toHaveBeenCalledOnce();
    const msg = JSON.parse(owner.send.mock.calls[0]![0]);
    expect(msg.type).toBe('cursor-update');
    expect(msg.userId).toBe('u-guest');
    expect(msg.x).toBe(50);
    expect(msg.y).toBe(30);
    expect(msg.view).toBe('preview');
  });

  it('updates cursor in clientsMeta', () => {
    const { wsClients, wsClientsMeta, guest } = createMockSession();
    handleCursorMove(guest, { x: 10, y: 20, view: 'code', file: 'App.tsx' }, wsClients, wsClientsMeta);

    const meta = wsClientsMeta.get(guest)!;
    expect(meta.cursor).toEqual({ x: 10, y: 20, view: 'code', file: 'App.tsx' });
    expect(meta.lastCursorAt).toBeGreaterThan(0);
  });
});

// ─── handlePeerChat ───────────────────────────────────────────────

describe('handlePeerChat', () => {
  it('broadcasts peer-message to all clients including sender', () => {
    const { wsClients, wsClientsMeta, owner, guest } = createMockSession();
    handlePeerChat(owner, { content: 'I\'ll handle the CSS' }, wsClients, wsClientsMeta);

    // Both owner AND guest should receive peer chat (sender sees own message)
    expect(owner.send).toHaveBeenCalledOnce();
    expect(guest.send).toHaveBeenCalledOnce();
    const msg = JSON.parse(guest.send.mock.calls[0]![0]);
    expect(msg.type).toBe('peer-message');
    expect(msg.userId).toBe('u-owner');
    expect(msg.displayName).toBe('Josh');
    expect(msg.avatarColor).toBe('#ef4444');
    expect(msg.content).toBe('I\'ll handle the CSS');
    expect(msg.timestamp).toBeTypeOf('number');
  });

  it('does nothing for empty content', () => {
    const { wsClients, wsClientsMeta, owner, guest } = createMockSession();
    handlePeerChat(owner, { content: '' }, wsClients, wsClientsMeta);
    expect(owner.send).not.toHaveBeenCalled();
    expect(guest.send).not.toHaveBeenCalled();
  });

  it('does nothing for viewer role', () => {
    const { wsClients, wsClientsMeta, owner, guest } = createMockSession();
    // Make guest a viewer
    wsClientsMeta.get(guest)!.role = 'viewer';
    handlePeerChat(guest, { content: 'hello' }, wsClients, wsClientsMeta);
    expect(owner.send).not.toHaveBeenCalled();
    expect(guest.send).not.toHaveBeenCalled();
  });
});

describe('handleAnnotationCreate', () => {
  it('records annotation history and broadcasts the annotation activity', () => {
    const { owner, guest, wsClients, wsClientsMeta } = createMockSession();
    const session = { wsClients, wsClientsMeta, annotationHistory: [] };

    handleAnnotationCreate(owner, {
      content: 'Fix the sidebar spacing',
      x: 12,
      y: 34,
      page: '/preview',
      projectId: 'proj-1',
    }, session, 'sess-1');

    expect(session.annotationHistory).toHaveLength(1);
    expect(session.annotationHistory[0]).toMatchObject({
      sessionId: 'sess-1',
      projectId: 'proj-1',
      createdBy: 'u-owner',
      page: '/preview',
      content: 'Fix the sidebar spacing',
      status: 'open',
    });

    expect(owner.send).toHaveBeenCalledTimes(2);
    expect(guest.send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(owner.send.mock.calls[0]![0])).toMatchObject({
      type: 'annotation-created',
      sessionId: 'sess-1',
      content: 'Fix the sidebar spacing',
    });
    expect(JSON.parse(owner.send.mock.calls[1]![0])).toMatchObject({
      type: 'peer-message',
      userId: 'u-owner',
      content: 'Commented on preview: Fix the sidebar spacing',
    });
  });
});
