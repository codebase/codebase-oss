// Service worker — short-lived RPC handler. Holds no long-running state and
// no SSE connection (MV3 evicts SWs after ~30s idle). Responsibilities:
//  • Open the side panel from the popup's "Open advanced view" button.
//  • Surface the action badge from the persisted unread map.
//  • Drive a periodic refresh via chrome.alarms so badge counts stay current
//    while the popup is closed.
//  • Open the onboarding tab on first install (the /downloads page).

import { getUnread, setBadge, totalUnread } from './lib/badge';

const ONBOARDING_URL = 'https://codebase.design/downloads';

async function refreshBadge(): Promise<void> {
  const map = await getUnread();
  await setBadge(totalUnread(map));
}

chrome.runtime.onInstalled.addListener((details) => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  void refreshBadge();

  // Set up a slow alarm — keeps the badge in sync without waking the SW
  // continuously. Real-time updates come from the popup/sidepanel writing
  // to chrome.storage.local, which fires onChanged.
  void chrome.alarms.create('badge-refresh', { periodInMinutes: 5 });

  if (details.reason === 'install') {
    chrome.tabs.create({ url: ONBOARDING_URL }).catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'badge-refresh') void refreshBadge();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'unread:v1' in changes) void refreshBadge();
});

chrome.notifications.onClicked.addListener((id) => {
  if (id.startsWith('msg:')) {
    chrome.windows.getCurrent({ populate: false }).then((win) => {
      if (typeof win.id === 'number') chrome.sidePanel.open({ windowId: win.id }).catch(() => {});
    }).catch(() => {});
  }
  chrome.notifications.clear(id);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'open-side-panel') {
    const tabId = msg.tabId ?? sender.tab?.id;
    const open = (args: chrome.sidePanel.OpenOptions) =>
      chrome.sidePanel.open(args)
        .then(() => sendResponse({ ok: true }))
        .catch((err: Error) => sendResponse({ ok: false, error: err.message }));
    if (typeof tabId === 'number') { void open({ tabId }); return true; }
    chrome.windows.getCurrent().then((win) => {
      if (typeof win.id !== 'number') sendResponse({ ok: false, error: 'no-window' });
      else void open({ windowId: win.id });
    });
    return true;
  }
  if (msg?.type === 'open-options') {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === 'refresh-badge') {
    void refreshBadge().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

// Initial badge sync on SW startup (cold or after eviction).
void refreshBadge();
