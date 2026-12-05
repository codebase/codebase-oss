import { describe, it, expect } from 'vitest';
import { roomId, messageId, messageTs, senderHandle, normalizeMessages, aggregateReactions, type Message, type Room } from './chat';

describe('id helpers', () => {
  it('prefers spacetimeRoomId over matrix/_id', () => {
    expect(roomId({ spacetimeRoomId: 's', matrixRoomId: 'm', _id: 'i' } as Room)).toBe('s');
    expect(roomId({ matrixRoomId: 'm', _id: 'i' } as Room)).toBe('m');
    expect(roomId({ _id: 'i' } as Room)).toBe('i');
  });
  it('prefers eventId over _id', () => {
    expect(messageId({ eventId: 'e' })).toBe('e');
    expect(messageId({ _id: 'i' })).toBe('i');
  });
  it('coerces ts from origin_server_ts', () => {
    expect(messageTs({ origin_server_ts: 1234 })).toBe(1234);
    expect(messageTs({ ts: 5678 })).toBe(5678);
    expect(messageTs({})).toBe(0);
  });
});

describe('senderHandle', () => {
  it('falls back through name → email → sender → Unknown', () => {
    expect(senderHandle({ senderName: 'Ada' })).toBe('Ada');
    expect(senderHandle({ senderEmail: 'a@b' })).toBe('a@b');
    expect(senderHandle({ sender: 'sender' })).toBe('sender');
    expect(senderHandle({})).toBe('Unknown');
  });
});

describe('normalizeMessages', () => {
  it('uses messages then chunk', () => {
    expect(normalizeMessages({ messages: [{ body: 'a' }] })[0].body).toBe('a');
    expect(normalizeMessages({ chunk: [{ body: 'b' }] })[0].body).toBe('b');
    expect(normalizeMessages({})).toEqual([]);
  });
});

describe('aggregateReactions', () => {
  it('sums counts per emoji per message', () => {
    const msgs: Message[] = [
      { eventId: 'e1', reactions: [{ emoji: '👍', count: 2 }, { emoji: '❤️', users: ['a', 'b'] }] },
      { eventId: 'e2', reactions: [{ key: '🚀', count: 1 }] },
    ];
    const out = aggregateReactions(msgs);
    expect(out.get('e1')?.get('👍')).toBe(2);
    expect(out.get('e1')?.get('❤️')).toBe(2);
    expect(out.get('e2')?.get('🚀')).toBe(1);
  });
});
