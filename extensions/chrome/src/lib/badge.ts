// Per-room unread counters and the action-badge / system-notification
// surfaces backed by them. Importable from both the SW (no DOM) and the
// document contexts (popup, sidepanel) — keep it dependency-light.

const KEY = 'unread:v1';
const ICON_URL = 'icons/icon-128.png';
const BADGE_COLOR = '#3b82f6';

export type UnreadMap = Record<string, number>;

export async function getUnread(): Promise<UnreadMap> {
  const stored = await chrome.storage.local.get(KEY);
  return (stored[KEY] as UnreadMap | undefined) ?? {};
}

export async function setUnreadMap(map: UnreadMap): Promise<void> {
  await chrome.storage.local.set({ [KEY]: map });
}

export async function bumpUnread(roomId: string, by = 1): Promise<UnreadMap> {
  const map = await getUnread();
  map[roomId] = (map[roomId] ?? 0) + by;
  await setUnreadMap(map);
  return map;
}

export async function clearUnread(roomId: string): Promise<UnreadMap> {
  const map = await getUnread();
  if (map[roomId]) {
    delete map[roomId];
    await setUnreadMap(map);
  }
  return map;
}

export function totalUnread(map: UnreadMap): number {
  return Object.values(map).reduce((sum, n) => sum + n, 0);
}

export async function setBadge(unread: number): Promise<void> {
  if (!chrome?.action?.setBadgeText) return;
  const text = unread > 0 ? (unread > 99 ? '99+' : String(unread)) : '';
  await chrome.action.setBadgeText({ text });
  if (unread > 0) {
    try { await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR }); } catch { /* MV2-ish guard */ }
  }
}

export async function notifyMessage(opts: { title: string; body: string; roomId?: string; enabled: boolean }): Promise<void> {
  if (!opts.enabled) return;
  if (!chrome?.notifications?.create) return;
  const id = `msg:${opts.roomId ?? 'global'}:${Date.now()}`;
  await new Promise<string>((resolve) => {
    chrome.notifications.create(id, {
      type: 'basic',
      title: opts.title,
      message: opts.body,
      iconUrl: ICON_URL,
      priority: 1,
    }, (created) => resolve(created));
  });
}

let audioCtx: AudioContext | null = null;
let lastDing = 0;

export async function ding(enabled: boolean): Promise<void> {
  if (!enabled || typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastDing < 1500) return;
  lastDing = now;
  try {
    if (!audioCtx) {
      const Ctor = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      audioCtx = new Ctor();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, audioCtx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.001, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, audioCtx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.22);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.25);
  } catch { /* autoplay policy may block — silent failure */ }
}
