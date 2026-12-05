import { ApiError } from '../lib/client';
import {
  listRooms, listMessages, sendMessage,
  normalizeMessages, roomId, messageId, messageTs, senderHandle, senderSeed,
  type Message, type Room,
} from '../lib/chat';
import { getSettings, setSettings, onSettingsChanged, type Settings } from '../lib/storage';
import { poll, type PollHandle } from '../lib/poller';
import { DOCS_LINKS } from '../lib/docs';
import {
  $, h, clear, relative, dayBucket, initials, avatarStyle,
  renderMarkdown, parseSlash, suggestSlash, uuid, debounce,
} from '../lib/util';
import { ding, clearUnread } from '../lib/badge';

const picker = $<HTMLSelectElement>('#roomPicker');
const messagesEl = $<HTMLElement>('#messages');
const input = $<HTMLTextAreaElement>('#input');
const sendBtn = $<HTMLButtonElement>('#send');
const banner = $<HTMLElement>('#banner');
const settingsBtn = $<HTMLButtonElement>('#settings');
const advancedBtn = $<HTMLButtonElement>('#advanced');
const statusPill = $<HTMLSpanElement>('#status-pill');
const statusDot = statusPill.querySelector('.dot') as HTMLSpanElement;
const statusLabel = statusPill.querySelector('.conn-label') as HTMLSpanElement;
const suggestEl = $<HTMLDivElement>('#suggest');
const loadingState = $<HTMLDivElement>('#loadingState');
const docsRail = $<HTMLDivElement>('#docs');

let rooms: Room[] = [];
let activeRoomId: string | null = null;
let renderedIds = new Set<string>();
let pendingIds = new Set<string>();
let lastTs = 0;
let poller: PollHandle | null = null;
let settings: Settings | null = null;

function applyTheme(): void {
  if (!settings) return;
  if (settings.theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', settings.theme);
}

function setStatus(state: 'ok' | 'warn' | 'err' | 'unknown', label: string): void {
  statusDot.className = `dot ${state === 'ok' ? 'ok' : state === 'warn' ? 'warn' : state === 'err' ? 'err' : ''}`.trim();
  statusLabel.textContent = label;
}

function showBanner(text: string, kind: 'warn' | 'err' = 'warn', actionable = false): void {
  banner.classList.remove('hidden');
  banner.classList.toggle('err', kind === 'err');
  clear(banner);
  banner.appendChild(document.createTextNode(text + ' '));
  if (actionable) {
    banner.appendChild(h('a', { on: { click: () => chrome.runtime.openOptionsPage() } }, 'Open settings'));
  }
}

function hideBanner(): void { banner.classList.add('hidden'); }

function renderDocsRail(): void {
  clear(docsRail);
  for (const link of DOCS_LINKS.slice(0, 3)) {
    docsRail.appendChild(h('a', { href: link.url, target: '_blank', rel: 'noopener noreferrer' }, link.label));
  }
}

function renderRooms(): void {
  picker.innerHTML = '';
  if (rooms.length === 0) {
    picker.appendChild(h('option', { value: '' }, '(no rooms yet)'));
    picker.disabled = true;
    return;
  }
  picker.disabled = false;
  for (const r of rooms) {
    picker.appendChild(h('option', { value: roomId(r) }, r.name || '(unnamed)'));
  }
  if (activeRoomId && rooms.some((r) => roomId(r) === activeRoomId)) picker.value = activeRoomId;
  else { activeRoomId = roomId(rooms[0]); picker.value = activeRoomId; }
}

function clearMessages(): void {
  clear(messagesEl);
  renderedIds = new Set();
  pendingIds = new Set();
  lastTs = 0;
}

function renderEmpty(): void {
  clearMessages();
  messagesEl.appendChild(h('div', { class: 'empty-state' },
    h('span', { class: 'glyph', 'aria-hidden': 'true' }, '💬'),
    h('span', { class: 'muted small' }, 'No messages yet — say hi.'),
  ));
}

function buildAvatar(seed: string, name: string): HTMLDivElement {
  return h('div', { class: 'avatar', style: avatarStyle(seed) }, initials(name));
}

function appendMessage(m: Message, prev?: Message): void {
  const id = messageId(m);
  if (id && renderedIds.has(id)) return;
  if (id) renderedIds.add(id);
  // Drop pending bubble whose clientMessageId matches an incoming server msg.
  const ph = pendingIds.size && (m as Message & { clientMessageId?: string }).clientMessageId;
  if (ph && pendingIds.has(ph)) {
    pendingIds.delete(ph);
    const node = messagesEl.querySelector(`[data-pending="${ph}"]`);
    node?.remove();
  }

  const ts = messageTs(m);
  if (ts > lastTs) lastTs = ts;

  const same = prev && senderSeed(prev) === senderSeed(m) && (ts - messageTs(prev) < 5 * 60_000);
  if (!same || ts === 0 || (prev && dayBucket(messageTs(prev)) !== dayBucket(ts))) {
    if (prev && dayBucket(messageTs(prev)) !== dayBucket(ts)) {
      messagesEl.appendChild(h('div', { class: 'day-divider' }, dayBucket(ts)));
    } else if (!prev && messagesEl.querySelector('.empty-state') == null) {
      messagesEl.appendChild(h('div', { class: 'day-divider' }, dayBucket(ts)));
    }
  }

  const handle = senderHandle(m);
  const seed = senderSeed(m);
  const row = h('div', { class: 'msg-row' + (same ? ' compact' : '') },
    buildAvatar(seed, handle),
    h('div', {},
      same ? null : h('div', { class: 'who-line' },
        h('span', { class: 'who' }, handle),
        settings?.showTimestamps !== false ? h('span', { class: 'when', title: new Date(ts).toLocaleString() }, relative(ts)) : null,
      ),
      h('div', { class: 'bubble' }, renderMarkdown(m.body || '')),
      m.edited ? h('span', { class: 'edited' }, '(edited)') : null,
    ),
  );
  if (id) row.dataset.id = id;
  messagesEl.appendChild(row);
}

function appendPending(body: string): string {
  const cid = uuid();
  pendingIds.add(cid);
  const seed = settings?.apiKey ? `me:${settings.apiKey.slice(0, 6)}` : 'me';
  const row = h('div', { class: 'msg-row', dataset: { pending: cid } },
    buildAvatar(seed, 'You'),
    h('div', {},
      h('div', { class: 'who-line' },
        h('span', { class: 'who' }, 'You'),
        h('span', { class: 'when' }, 'sending…'),
      ),
      h('div', { class: 'bubble pending' }, renderMarkdown(body)),
    ),
  );
  messagesEl.appendChild(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return cid;
}

function markPendingFailed(cid: string): void {
  const node = messagesEl.querySelector<HTMLElement>(`[data-pending="${cid}"]`);
  if (!node) return;
  const bubble = node.querySelector<HTMLElement>('.bubble');
  bubble?.classList.remove('pending');
  bubble?.classList.add('failed');
  const when = node.querySelector<HTMLElement>('.when');
  if (when) when.textContent = 'failed — click to retry';
  node.style.cursor = 'pointer';
  node.addEventListener('click', () => {
    pendingIds.delete(cid);
    node.remove();
    input.value = bubble?.textContent || '';
    input.focus();
  }, { once: true });
}

async function loadAndRenderMessages(): Promise<void> {
  if (!activeRoomId) return;
  const payload = await listMessages(activeRoomId, 30);
  const msgs = normalizeMessages(payload).slice().sort((a, b) => messageTs(a) - messageTs(b));
  if (msgs.length === 0 && messagesEl.childElementCount === 0) {
    renderEmpty();
    return;
  }
  if (messagesEl.querySelector('.empty-state')) clearMessages();
  let prev: Message | undefined;
  let added = false;
  for (const m of msgs) {
    const id = messageId(m);
    if (id && renderedIds.has(id)) { prev = m; continue; }
    appendMessage(m, prev);
    prev = m;
    added = true;
  }
  if (added) {
    messagesEl.scrollTop = messagesEl.scrollHeight;
    void ding(settings?.sound ?? false);
  }
}

function renderSuggest(query: string): void {
  const matches = suggestSlash(query);
  if (matches.length === 0) { suggestEl.hidden = true; clear(suggestEl); return; }
  clear(suggestEl);
  for (const c of matches) {
    suggestEl.appendChild(h('button', {
      type: 'button',
      on: { click: () => { input.value = `/${c.name} `; input.focus(); suggestEl.hidden = true; clear(suggestEl); } },
    }, h('span', { class: 'label' }, `/${c.name}`), h('span', { class: 'hint' }, c.description)));
  }
  suggestEl.hidden = false;
}

async function handleSlash(text: string): Promise<boolean> {
  const parsed = parseSlash(text);
  if (!parsed) return false;
  const action = parsed.command.run(parsed.args);
  switch (action.kind) {
    case 'open-url': window.open(action.url, '_blank', 'noopener'); break;
    case 'open-options': chrome.runtime.openOptionsPage(); break;
    case 'clear': clearMessages(); renderEmpty(); break;
    case 'set-room': {
      const target = rooms.find((r) => (r.name || '').toLowerCase().includes(action.query.toLowerCase()));
      if (target) selectRoom(roomId(target));
      else showBanner(`No room matched "${action.query}".`, 'warn');
      break;
    }
    case 'help': {
      clearMessages();
      const help = action.commands.map((c) => `**/${c.name}** — ${c.description}`).join('\n');
      messagesEl.appendChild(h('div', { class: 'msg-row' },
        buildAvatar('codebase', 'CB'),
        h('div', {}, h('div', { class: 'who-line' }, h('span', { class: 'who' }, 'Codebase')), h('div', { class: 'bubble' }, renderMarkdown(help))),
      ));
      break;
    }
  }
  input.value = '';
  return true;
}

function selectRoom(id: string): void {
  activeRoomId = id;
  picker.value = id;
  void setSettings({ lastRoomId: id });
  void clearUnread(id);
  clearMessages();
  startPolling();
}

function startPolling(): void {
  poller?.stop();
  poller = poll(loadAndRenderMessages, 5_000, (err) => {
    if (err instanceof ApiError && err.status === 401) {
      setStatus('err', 'unauthorized');
      showBanner('API key missing or invalid.', 'err', true);
    } else if (err instanceof ApiError && err.status === 429) {
      setStatus('warn', 'rate-limited');
      showBanner('Rate limited — backing off…', 'warn');
    } else {
      setStatus('warn', 'offline');
    }
  });
}

picker.addEventListener('change', () => selectRoom(picker.value));

const renderSuggestDebounced = debounce(renderSuggest, 80);
input.addEventListener('input', () => {
  sendBtn.disabled = !input.value.trim() || !activeRoomId;
  renderSuggestDebounced(input.value);
  // Auto-grow up to ~3 lines
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 80) + 'px';
});

sendBtn.addEventListener('click', async () => {
  const text = input.value.trim();
  if (!text || !activeRoomId) return;
  if (await handleSlash(text)) return;
  sendBtn.disabled = true;
  const cid = appendPending(text);
  input.value = '';
  input.style.height = 'auto';
  try {
    await sendMessage(activeRoomId, text, { clientMessageId: cid });
    hideBanner();
    setStatus('ok', 'online');
    await loadAndRenderMessages();
  } catch (err) {
    markPendingFailed(cid);
    if (err instanceof ApiError && err.status === 401) showBanner('API key missing or invalid.', 'err', true);
    else if (err instanceof ApiError && err.status === 429) showBanner('Rate limited — wait a moment.', 'warn');
    else showBanner('Send failed.', 'err');
  } finally {
    sendBtn.disabled = !input.value.trim();
  }
});

input.addEventListener('keydown', (e) => {
  const enterSends = settings?.enterToSend !== false;
  if (e.key === 'Enter') {
    if (enterSends && !e.shiftKey) { e.preventDefault(); sendBtn.click(); }
    if (!enterSends && (e.shiftKey || e.metaKey || e.ctrlKey)) { e.preventDefault(); sendBtn.click(); }
  }
  if (e.key === 'Escape') { suggestEl.hidden = true; clear(suggestEl); }
});

settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());

advancedBtn.addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.runtime.sendMessage({ type: 'open-side-panel', tabId: tab?.id });
  window.close();
});

window.addEventListener('pagehide', () => poller?.stop());

onSettingsChanged((next) => { settings = next; applyTheme(); });

async function bootstrap(): Promise<void> {
  renderDocsRail();
  settings = await getSettings();
  applyTheme();
  if (!settings.apiKey) {
    loadingState.remove();
    setStatus('warn', 'no key');
    showBanner('Add your API key to start chatting.', 'warn', true);
    picker.disabled = true;
    sendBtn.disabled = true;
    input.disabled = true;
    return;
  }
  setStatus('unknown', 'connecting');
  activeRoomId = settings.lastRoomId ?? null;
  try {
    const list = await listRooms();
    rooms = list.rooms ?? [];
    loadingState.remove();
    renderRooms();
    setStatus('ok', 'online');
    if (activeRoomId) {
      void clearUnread(activeRoomId);
      startPolling();
    } else if (rooms.length === 0) {
      messagesEl.appendChild(h('div', { class: 'empty-state' },
        h('span', { class: 'glyph', 'aria-hidden': 'true' }, '✨'),
        h('span', { class: 'muted small' }, 'No rooms yet — open the side panel to create one.'),
      ));
    }
  } catch (err) {
    loadingState.remove();
    if (err instanceof ApiError && err.status === 401) {
      setStatus('err', 'unauthorized');
      showBanner('API key invalid.', 'err', true);
    } else {
      setStatus('err', 'offline');
      showBanner('Could not reach the chat API.', 'err');
    }
  }
}

void bootstrap();
