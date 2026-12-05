// Shared types + thin endpoint wrappers for the v1 chat API.
import { request } from './client';

export type Room = {
  _id?: string;
  spacetimeRoomId?: string;
  matrixRoomId?: string;
  name?: string;
  topic?: string;
  memberCount?: number;
  lastMessagePreview?: string;
  lastMessageAt?: number;
};

export type Reaction = {
  emoji?: string;
  key?: string;
  count?: number;
  users?: string[];
};

export type Message = {
  eventId?: string;
  _id?: string;
  body?: string;
  sender?: string;
  senderName?: string;
  senderEmail?: string;
  senderAvatar?: string;
  ts?: number;
  origin_server_ts?: number;
  msgtype?: string;
  edited?: boolean;
  editedTs?: number;
  reactions?: Reaction[];
  replyToEventId?: string;
};

export type Member = {
  userName?: string;
  userEmail?: string;
  userAvatar?: string;
  platformUserId?: string;
  role?: string;
};

export function roomId(r: Room): string {
  return String(r.spacetimeRoomId || r.matrixRoomId || r._id || '');
}

export function messageId(m: Message): string {
  return String(m.eventId || m._id || '');
}

export function messageTs(m: Message): number {
  return Number(m.ts || m.origin_server_ts || 0);
}

export function senderHandle(m: Message): string {
  return String(m.senderName || m.senderEmail || m.sender || 'Unknown');
}

export function senderSeed(m: Message): string {
  return String(m.sender || m.senderEmail || m.senderName || '?');
}

export async function listRooms(): Promise<{ rooms: Room[] }> {
  return request('/api/v1/chat/rooms');
}

export async function listMessages(rid: string, limit = 50): Promise<{ messages?: Message[]; chunk?: Message[] }> {
  return request(`/api/v1/chat/rooms/${encodeURIComponent(rid)}/messages?limit=${limit}`);
}

export async function listMembers(rid: string): Promise<{ members: Member[] }> {
  return request(`/api/v1/chat/rooms/${encodeURIComponent(rid)}/members`);
}

export async function sendMessage(rid: string, body: string, opts: { clientMessageId?: string; replyToEventId?: string } = {}): Promise<Message> {
  return request(`/api/v1/chat/rooms/${encodeURIComponent(rid)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ body, msgtype: 'm.text', ...opts }),
  });
}

export async function editMessage(rid: string, eventId: string, body: string): Promise<unknown> {
  return request(`/api/v1/chat/rooms/${encodeURIComponent(rid)}/messages/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ body }),
  });
}

export async function deleteMessage(rid: string, eventId: string, reason?: string): Promise<unknown> {
  return request(`/api/v1/chat/rooms/${encodeURIComponent(rid)}/messages/${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ reason: reason ?? '' }),
  });
}

export async function reactToMessage(rid: string, eventId: string, emoji: string): Promise<unknown> {
  return request(
    `/api/v1/chat/rooms/${encodeURIComponent(rid)}/messages/${encodeURIComponent(eventId)}/reactions`,
    { method: 'POST', body: JSON.stringify({ emoji }) },
  );
}

export async function unreactMessage(rid: string, eventId: string, emoji: string): Promise<unknown> {
  return request(
    `/api/v1/chat/rooms/${encodeURIComponent(rid)}/messages/${encodeURIComponent(eventId)}/reactions/${encodeURIComponent(emoji)}`,
    { method: 'DELETE' },
  );
}

export async function createRoom(name: string, topic?: string): Promise<Room> {
  return request('/api/v1/chat/rooms', {
    method: 'POST',
    body: JSON.stringify({ name, topic }),
  });
}

export function normalizeMessages(payload: { messages?: Message[]; chunk?: Message[] }): Message[] {
  return payload.messages ?? payload.chunk ?? [];
}

export function aggregateReactions(messages: Message[]): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const m of messages) {
    const id = messageId(m);
    if (!id || !m.reactions) continue;
    const bucket = out.get(id) ?? new Map<string, number>();
    for (const r of m.reactions) {
      const emoji = r.emoji || r.key;
      if (!emoji) continue;
      const count = r.count ?? (r.users?.length ?? 1);
      bucket.set(emoji, (bucket.get(emoji) ?? 0) + count);
    }
    out.set(id, bucket);
  }
  return out;
}
