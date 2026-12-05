// Notification + sound helpers. Both are gated on user opt-in stored in
// settings. Service worker callers route through chrome.notifications;
// document callers use the same API directly.

import { getSettings } from './storage';

const ICON_URL = 'icons/icon-128.png';

export async function notifyMessage(opts: { title: string; body: string; roomId?: string }): Promise<void> {
  const s = await getSettings();
  if (!s.notifications) return;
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

export async function setBadge(unread: number): Promise<void> {
  const text = unread > 0 ? (unread > 99 ? '99+' : String(unread)) : '';
  await chrome.action.setBadgeText({ text });
  if (unread > 0) await chrome.action.setBadgeBackgroundColor({ color: '#3b82f6' });
}
