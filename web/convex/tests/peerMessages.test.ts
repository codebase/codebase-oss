/**
 * Q-55: Peer chat message tests
 */
import { describe, it, expect } from 'vitest';
import { convexTest } from 'convex-test';
import schema from '../schema';
import { internal } from '../_generated/api';
import { modules } from './test.setup';

describe('peerMessages', () => {
  const ct = () => convexTest({ schema, modules } as any);

  it('sends a message and retrieves it by session', async () => {
    const t = convexTest({ schema, modules });
    await t.mutation(internal.peerMessages.send, {
      sessionId: 's-1',
      userId: 'u-1',
      displayName: 'Josh',
      avatarColor: '#ef4444',
      content: 'I\'ll handle the CSS',
      timestamp: 1000,
    });
    const msgs = await t.query(internal.peerMessages.listBySession, { sessionId: 's-1', limit: 50 });
    expect(msgs).toHaveLength(1);
    expect(msgs[0].content).toBe('I\'ll handle the CSS');
    expect(msgs[0].avatarColor).toBe('#ef4444');
  });

  it('respects limit param', async () => {
    const t = convexTest({ schema, modules });
    for (let i = 0; i < 5; i++) {
      await t.mutation(internal.peerMessages.send, {
        sessionId: 's-1',
        userId: 'u-1',
        displayName: 'Josh',
        avatarColor: '#ef4444',
        content: `Message ${i}`,
        timestamp: 1000 + i,
      });
    }
    const msgs = await t.query(internal.peerMessages.listBySession, { sessionId: 's-1', limit: 3 });
    expect(msgs).toHaveLength(3);
  });
});
