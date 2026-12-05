import { describe, it, expect } from 'vitest';
import { convexTest } from 'convex-test';
import schema from '../schema';
import { internal } from '../_generated/api';
import { modules } from './test.setup';

const BASE = { sessionId: 's-1', createdBy: 'u-1', displayName: 'Josh', avatarColor: '#ef4444', x: 50, y: 30, page: '/', content: 'This button is misaligned' };

describe('annotations', () => {
  const ct = () => convexTest({ schema, modules } as any);

  it('creates and lists an annotation', async () => {
    const t = ct();
    await t.mutation(internal.annotations.create, BASE);
    const list = await t.query(internal.annotations.listBySession, { sessionId: 's-1' });
    expect(list).toHaveLength(1);
    expect(list[0].content).toBe('This button is misaligned');
    expect(list[0].status).toBe('open');
    expect(list[0].x).toBe(50);
  });

  it('replies to an annotation', async () => {
    const t = ct();
    const id = await t.mutation(internal.annotations.create, BASE);
    await t.mutation(internal.annotations.reply, {
      annotationId: id, userId: 'u-2', displayName: 'Alice', avatarColor: '#3b82f6', content: 'I agree, fixing now',
    });
    const replies = await t.query(internal.annotations.listReplies, { annotationId: id });
    expect(replies).toHaveLength(1);
    expect(replies[0].content).toBe('I agree, fixing now');
  });

  it('resolves an annotation and filters it from default list', async () => {
    const t = ct();
    const id = await t.mutation(internal.annotations.create, BASE);
    await t.mutation(internal.annotations.resolve, { annotationId: id, resolvedBy: 'u-2' });
    const open = await t.query(internal.annotations.listBySession, { sessionId: 's-1' });
    expect(open).toHaveLength(0);
    const all = await t.query(internal.annotations.listBySession, { sessionId: 's-1', includeResolved: true });
    expect(all).toHaveLength(1);
    expect(all[0].status).toBe('resolved');
  });
});
