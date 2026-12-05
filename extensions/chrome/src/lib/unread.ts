// Per-room unread counters persisted to chrome.storage.local. The room view
// flushes its own counter on focus; the SW reads the aggregate to set the
// action badge.

const KEY = 'unread:v1';

export type UnreadMap = Record<string, number>;

export async function getUnread(): Promise<UnreadMap> {
  const stored = await chrome.storage.local.get(KEY);
  return (stored[KEY] as UnreadMap | undefined) ?? {};
}

export async function setUnread(map: UnreadMap): Promise<void> {
  await chrome.storage.local.set({ [KEY]: map });
}

export async function bumpUnread(roomId: string, by = 1): Promise<UnreadMap> {
  const map = await getUnread();
  map[roomId] = (map[roomId] ?? 0) + by;
  await setUnread(map);
  return map;
}

export async function clearUnread(roomId: string): Promise<UnreadMap> {
  const map = await getUnread();
  if (map[roomId]) {
    delete map[roomId];
    await setUnread(map);
  }
  return map;
}

export function totalUnread(map: UnreadMap): number {
  return Object.values(map).reduce((sum, n) => sum + n, 0);
}
