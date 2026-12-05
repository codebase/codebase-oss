import { ApiError } from '../lib/client';
import {
  listRooms, listMessages, listMembers, sendMessage, editMessage, deleteMessage,
  reactToMessage, unreactMessage, createRoom, normalizeMessages, aggregateReactions,
  roomId, messageId, messageTs, senderHandle, senderSeed,
  type Member, type Message, type Room,
} from '../lib/chat';
import { getSettings, setSettings, onSettingsChanged, type Settings } from '../lib/storage';
import { poll, type PollHandle } from '../lib/poller';
import { DOCS_LINKS } from '../lib/docs';
import {
  $, h, clear, relative, dayBucket, initials, avatarStyle,
  renderMarkdown, plainPreview, parseSlash, suggestSlash, SLASH_COMMANDS,
  uuid, debounce,
} from '../lib/util';
import { ding, clearUnread } from '../lib/badge';

const REACTIONS = ['👍', '🎉', '❤️', '👀', '🚀'];

const roomList = $<HTMLUListElement>('#roomList');
const roomFilter = $<HTMLInputElement>('#roomFilter');
const reloadBtn = $<HTMLButtonElement>('#reload');
const newRoomBtn = $<HTMLButtonElement>('#newRoom');
const roomNameEl = $<HTMLHeadingElement>('#roomName');
const roomTopicEl = $<HTMLSpanElement>('#roomTopic');
const membersEl = $<HTMLDivElement>('#members');
const toggleMembersBtn = $<HTMLButtonElement>('#toggleMembers');
const messagesEl = $<HTMLElement>('#messages');
const banner = $<HTMLElement>('#banner');
const input = $<HTMLTextAreaElement>('#input');
const sendBtn = $<HTMLButtonElement>('#send');
const settingsBtn = $<HTMLButtonElement>('#settings');
const docsRail = $<HTMLDivElement>('#docs');
const suggestEl = $<HTMLDivElement>('#suggest');
const statusPill = $<HTMLSpanElement>('#status-pill');
const statusDot = statusPill.querySelector('.dot') as HTMLSpanElement;
const statusLabel = statusPill.querySelector('.conn-label') as HTMLSpanElement;
const emptyHint = $<HTMLDivElement>('#emptyHint');
const paletteBtn = $<HTMLButtonElement>('#palette');
const paletteOverlay = $<HTMLDivElement>('#palette-overlay');
const paletteInput = $<HTMLInputElement>('#palette-input');
const paletteResults = $<HTMLUListElement>('#palette-results');

const newroomOverlay = $<HTMLDivElement>('#newroom-overlay');
const newroomName = $<HTMLInputElement>('#newroom-name');
const newroomTopic = $<HTMLInputElement>('#newroom-topic');
const newroomCancel = $<HTMLButtonElement>('#newroom-cancel');
const newroomCreate = $<HTMLButtonElement>('#newroom-create');

let rooms: Room[] = [];
let activeRoomId: string | null = null;
let renderedIds = new Set<string>();
let pendingIds = new Set<string>();
let members: Member[] = [];
let lastReactions: Map<string, Map<string, number>> = new Map();
let poller: PollHandle | null = null;
let settings: Settings | null = null;
let paletteIdx = 0;

interface PaletteItem { kind: 'room' | 'command' | 'doc'; label: string; hint?: string; run: () => void; }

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
  if (actionable) banner.appendChild(h('a', { on: { click: () => chrome.runtime.openOptionsPage() } }, 'Open settings'));
}

function hideBanner(): void { banner.classList.add('hidden'); }

function renderDocsRail(): void {
  clear(docsRail);
  for (const link of DOCS_LINKS) {
    docsRail.appendChild(h('a', { href: link.url, target: '_blank', rel: 'noopener noreferrer' }, link.label));
  }
}

function renderRooms(): void {
  clear(roomList);
  const filter = roomFilter.value.trim().toLowerCase();
  const visible = filter ? rooms.filter((r) => (r.name || '').toLowerCase().includes(filter)) : rooms;
  if (visible.length === 0) {
    roomList.appendChild(h('li', { class: 'muted small', style: { padding: '12px', cursor: 'default' } }, filter ? 'No matches.' : 'No rooms yet.'));
    return;
  }
  for (const r of visible) {
    const id = roomId(r);
    const li = h('li', {
      class: id === activeRoomId ? 'active' : '',
      on: { click: () => selectRoom(id) },
    },
      h('div', { class: 'room-line' },
        h('span', { class: 'room-name' }, r.name || '(unnamed)'),
      ),
      r.lastMessagePreview ? h('span', { class: 'preview' }, r.lastMessagePreview) : null,
    );
    roomList.appendChild(li);
  }
}

function clearMessages(): void {
  clear(messagesEl);
  renderedIds = new Set();
  pendingIds = new Set();
  lastReactions = new Map();
}

function renderEmpty(roomName: string): void {
  clearMessages();
  messagesEl.appendChild(h('div', { class: 'empty-state' },
    h('span', { class: 'glyph', 'aria-hidden': 'true' }, '✨'),
    h('span', { class: 'muted small' }, `No messages in ${roomName} yet — be the first.`),
  ));
}

function buildAvatar(seed: string, name: string): HTMLDivElement {
  return h('div', { class: 'avatar', style: avatarStyle(seed) }, initials(name));
}

function reactionsRow(id: string): HTMLElement {
  const wrap = h('div', { class: 'reactions' });
  const counts = lastReactions.get(id);
  if (counts) {
    for (const [emoji, n] of counts) {
      wrap.appendChild(h('button', {
        class: 'pill', type: 'button',
        on: { click: () => void unreactAndRefresh(id, emoji) },
      }, emoji, ' ', String(n)));
    }
  }
  // Add-reaction picker as a single pill that expands inline.
  const add = h('button', { class: 'pill add', type: 'button', title: 'Add reaction' }, '＋');
  add.addEventListener('click', () => {
    if (add.dataset.expanded) { add.dataset.expanded = ''; clear(add); add.appendChild(document.createTextNode('＋')); return; }
    add.dataset.expanded = '1';
    clear(add);
    for (const e of REACTIONS) {
      const b = h('button', {
        class: 'pill', type: 'button',
        on: { click: (ev: Event) => { ev.stopPropagation(); void reactAndRefresh(id, e); } },
      }, e);
      add.appendChild(b);
    }
  });
  wrap.appendChild(add);
  return wrap;
}

function appendMessage(m: Message, prev?: Message): void {
  const id = messageId(m);
  if (id && renderedIds.has(id)) return;
  if (id) renderedIds.add(id);

  const ph = (m as Message & { clientMessageId?: string }).clientMessageId;
  if (ph && pendingIds.has(ph)) {
    pendingIds.delete(ph);
    messagesEl.querySelector(`[data-pending="${ph}"]`)?.remove();
  }

  const ts = messageTs(m);
  if (prev && dayBucket(messageTs(prev)) !== dayBucket(ts)) {
    messagesEl.appendChild(h('div', { class: 'day-divider' }, dayBucket(ts)));
  } else if (!prev) {
    messagesEl.appendChild(h('div', { class: 'day-divider' }, dayBucket(ts)));
  }

  const same = prev && senderSeed(prev) === senderSeed(m) && (ts - messageTs(prev) < 5 * 60_000)
    && dayBucket(messageTs(prev)) === dayBucket(ts);
  const handle = senderHandle(m);
  const seed = senderSeed(m);
  const mentionSet = new Set(members.map((mb) => (mb.userName || '').toLowerCase()));
  const row = h('div', { class: 'msg-row' + (same ? ' compact' : ''), dataset: id ? { id } : undefined },
    buildAvatar(seed, handle),
    h('div', {},
      same ? null : h('div', { class: 'who-line' },
        h('span', { class: 'who' }, handle),
        settings?.showTimestamps !== false ? h('span', { class: 'when', title: new Date(ts).toLocaleString() }, relative(ts)) : null,
      ),
      h('div', { class: 'bubble' }, renderMarkdown(m.body || '', mentionSet),
        m.edited ? h('span', { class: 'edited' }, '(edited)') : null,
      ),
      reactionsRow(id),
      buildActions(id, m),
    ),
  );
  messagesEl.appendChild(row);
}

function buildActions(id: string, m: Message): HTMLElement {
  const wrap = h('div', { class: 'msg-actions' });
  for (const e of REACTIONS.slice(0, 3)) {
    wrap.appendChild(h('button', { type: 'button', title: `React ${e}`, on: { click: () => void reactAndRefresh(id, e) } }, e));
  }
  wrap.appendChild(h('button', {
    type: 'button', title: 'Edit',
    on: { click: () => void promptEdit(id, m.body || '') },
  }, '✎'));
  wrap.appendChild(h('button', {
    type: 'button', title: 'Delete',
    on: { click: () => void promptDelete(id) },
  }, '🗑'));
  return wrap;
}

async function reactAndRefresh(id: string, emoji: string): Promise<void> {
  if (!activeRoomId) return;
  try {
    await reactToMessage(activeRoomId, id, emoji);
    hideBanner();
    await loadAndRenderMessages();
  } catch (err) {
    if (err instanceof ApiError && err.status === 429) showBanner('Rate limited.', 'warn');
    else showBanner('Reaction failed.', 'err');
  }
}

async function unreactAndRefresh(id: string, emoji: string): Promise<void> {
  if (!activeRoomId) return;
  try {
    await unreactMessage(activeRoomId, id, emoji);
    await loadAndRenderMessages();
  } catch { /* swallow — duplicate clicks may 404 */ }
}

async function promptEdit(id: string, current: string): Promise<void> {
  if (!activeRoomId) return;
  const next = window.prompt('Edit message:', current);
  if (next == null || next === current) return;
  try {
    await editMessage(activeRoomId, id, next);
    await loadAndRenderMessages();
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) showBanner('You can only edit your own messages.', 'warn');
    else showBanner('Edit failed.', 'err');
  }
}

async function promptDelete(id: string): Promise<void> {
  if (!activeRoomId) return;
  if (!window.confirm('Delete this message?')) return;
  try {
    await deleteMessage(activeRoomId, id);
    await loadAndRenderMessages();
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) showBanner('You can only delete your own messages.', 'warn');
    else showBanner('Delete failed.', 'err');
  }
}

function appendPending(body: string): string {
  const cid = uuid();
  pendingIds.add(cid);
  const seed = settings?.apiKey ? `me:${settings.apiKey.slice(0, 6)}` : 'me';
  const row = h('div', { class: 'msg-row', dataset: { pending: cid } },
    buildAvatar(seed, 'You'),
    h('div', {},
      h('div', { class: 'who-line' }, h('span', { class: 'who' }, 'You'), h('span', { class: 'when' }, 'sending…')),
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

async function loadMembers(): Promise<void> {
  clear(membersEl);
  if (!activeRoomId) return;
  try {
    const data = await listMembers(activeRoomId);
    members = (data.members ?? []);
    if (membersEl.hidden) return;
    for (const mb of members.slice(0, 24)) {
      const name = mb.userName || mb.userEmail || 'Unknown';
      membersEl.appendChild(h('span', { class: 'member-chip' },
        h('span', { class: 'av', style: avatarStyle(mb.platformUserId || mb.userEmail || name) }, initials(name)),
        name,
      ));
    }
    if (members.length > 24) membersEl.appendChild(h('span', { class: 'chip' }, `+${members.length - 24}`));
  } catch { members = []; }
}

async function loadAndRenderMessages(): Promise<void> {
  if (!activeRoomId) return;
  const payload = await listMessages(activeRoomId, 80);
  const msgs = normalizeMessages(payload).slice().sort((a, b) => messageTs(a) - messageTs(b));
  lastReactions = aggregateReactions(msgs);

  if (msgs.length === 0 && messagesEl.childElementCount === 0) {
    renderEmpty(rooms.find((r) => roomId(r) === activeRoomId)?.name || 'this room');
    return;
  }
  if (messagesEl.querySelector('.empty-state')) clearMessages();
  let prev: Message | undefined;
  let added = false;
  for (const m of msgs) {
    if (renderedIds.has(messageId(m))) { prev = m; continue; }
    appendMessage(m, prev);
    prev = m;
    added = true;
  }
  if (added) {
    messagesEl.scrollTop = messagesEl.scrollHeight;
    void ding(settings?.sound ?? false);
  }
}

function startPolling(): void {
  poller?.stop();
  poller = poll(loadAndRenderMessages, 5_000, (err) => {
    if (err instanceof ApiError && err.status === 401) { setStatus('err', 'unauthorized'); showBanner('API key invalid.', 'err', true); }
    else if (err instanceof ApiError && err.status === 429) { setStatus('warn', 'rate-limited'); showBanner('Rate limited — backing off…', 'warn'); }
    else setStatus('warn', 'offline');
  });
}

function selectRoom(id: string): void {
  activeRoomId = id;
  void setSettings({ lastRoomId: id });
  void clearUnread(id);
  emptyHint.remove();
  const room = rooms.find((r) => roomId(r) === id);
  roomNameEl.textContent = room?.name || '(unnamed)';
  roomTopicEl.textContent = room?.topic || '';
  input.disabled = false;
  sendBtn.disabled = !input.value.trim();
  hideBanner();
  clearMessages();
  renderRooms();
  void loadMembers();
  startPolling();
}

reloadBtn.addEventListener('click', async () => {
  try {
    setStatus('unknown', 'refreshing');
    const list = await listRooms();
    rooms = list.rooms ?? [];
    renderRooms();
    setStatus('ok', 'online');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { setStatus('err', 'unauthorized'); showBanner('API key invalid.', 'err', true); }
    else { setStatus('err', 'offline'); showBanner('Could not reach the chat API.', 'err'); }
  }
});

newRoomBtn.addEventListener('click', () => openNewRoom());
newroomCancel.addEventListener('click', () => { newroomOverlay.hidden = true; newroomName.value = ''; newroomTopic.value = ''; });
newroomCreate.addEventListener('click', async () => {
  const name = newroomName.value.trim();
  if (!name) { newroomName.focus(); return; }
  newroomCreate.disabled = true;
  try {
    const created = await createRoom(name, newroomTopic.value.trim() || undefined);
    newroomOverlay.hidden = true;
    newroomName.value = ''; newroomTopic.value = '';
    const list = await listRooms();
    rooms = list.rooms ?? [];
    renderRooms();
    const cid = roomId(created) || roomId(rooms[0]);
    if (cid) selectRoom(cid);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) showBanner('API key invalid.', 'err', true);
    else showBanner('Could not create room.', 'err');
  } finally {
    newroomCreate.disabled = false;
  }
});

function openNewRoom(): void {
  newroomOverlay.hidden = false;
  newroomName.focus();
}

toggleMembersBtn.addEventListener('click', () => {
  membersEl.hidden = !membersEl.hidden;
  if (!membersEl.hidden && members.length === 0) void loadMembers();
});

roomFilter.addEventListener('input', () => renderRooms());

const renderSuggestDebounced = debounce((q: string) => {
  const matches = suggestSlash(q);
  if (matches.length === 0) { suggestEl.hidden = true; clear(suggestEl); return; }
  clear(suggestEl);
  for (const c of matches) {
    suggestEl.appendChild(h('button', {
      type: 'button',
      on: { click: () => { input.value = `/${c.name} `; input.focus(); suggestEl.hidden = true; clear(suggestEl); } },
    }, h('span', { class: 'label' }, `/${c.name}`), h('span', { class: 'hint' }, c.description)));
  }
  suggestEl.hidden = false;
}, 80);

input.addEventListener('input', () => {
  sendBtn.disabled = !input.value.trim() || !activeRoomId;
  renderSuggestDebounced(input.value);
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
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

async function handleSlash(text: string): Promise<boolean> {
  const parsed = parseSlash(text);
  if (!parsed) return false;
  const action = parsed.command.run(parsed.args);
  switch (action.kind) {
    case 'open-url': window.open(action.url, '_blank', 'noopener'); break;
    case 'open-options': chrome.runtime.openOptionsPage(); break;
    case 'clear': clearMessages(); renderEmpty(rooms.find((r) => roomId(r) === activeRoomId)?.name || 'this room'); break;
    case 'set-room': {
      const target = rooms.find((r) => (r.name || '').toLowerCase().includes(action.query.toLowerCase()));
      if (target) selectRoom(roomId(target));
      else showBanner(`No room matched "${action.query}".`, 'warn');
      break;
    }
    case 'help': openPalette(''); break;
  }
  input.value = '';
  return true;
}

// ─── Command palette ─────────────────────────────────────────────────────────

function paletteItems(query: string): PaletteItem[] {
  const q = query.trim().toLowerCase();
  const items: PaletteItem[] = [];
  for (const r of rooms) {
    const name = r.name || '';
    if (!q || name.toLowerCase().includes(q) || (r.topic || '').toLowerCase().includes(q)) {
      items.push({ kind: 'room', label: name, hint: r.lastMessagePreview ? plainPreview(r.lastMessagePreview, 60) : r.topic, run: () => selectRoom(roomId(r)) });
    }
  }
  for (const c of SLASH_COMMANDS) {
    if (!q || c.name.startsWith(q.replace(/^\//, ''))) {
      items.push({ kind: 'command', label: `/${c.name}`, hint: c.description, run: () => { input.value = `/${c.name} `; input.focus(); } });
    }
  }
  for (const d of DOCS_LINKS) {
    if (!q || d.label.toLowerCase().includes(q) || d.slug.includes(q)) {
      items.push({ kind: 'doc', label: d.label, hint: d.url.replace(/^https?:\/\//, ''), run: () => window.open(d.url, '_blank', 'noopener') });
    }
  }
  return items.slice(0, 30);
}

function renderPalette(): void {
  const items = paletteItems(paletteInput.value);
  clear(paletteResults);
  paletteIdx = Math.min(paletteIdx, Math.max(0, items.length - 1));
  items.forEach((it, i) => {
    paletteResults.appendChild(h('li', {
      class: i === paletteIdx ? 'active' : '',
      role: 'option',
      on: {
        click: () => { it.run(); closePalette(); },
        mouseenter: () => { paletteIdx = i; renderPalette(); },
      },
    },
      h('span', { class: 'kind' }, it.kind),
      h('span', { class: 'label' }, h('div', {}, it.label), it.hint ? h('span', { class: 'hint' }, it.hint) : null),
    ));
  });
}

function openPalette(seed: string): void {
  paletteOverlay.hidden = false;
  paletteInput.value = seed;
  paletteIdx = 0;
  renderPalette();
  paletteInput.focus();
}

function closePalette(): void {
  paletteOverlay.hidden = true;
  paletteInput.value = '';
}

paletteBtn.addEventListener('click', () => openPalette(''));
paletteInput.addEventListener('input', () => { paletteIdx = 0; renderPalette(); });
paletteInput.addEventListener('keydown', (e) => {
  const items = paletteItems(paletteInput.value);
  if (e.key === 'ArrowDown') { e.preventDefault(); paletteIdx = Math.min(paletteIdx + 1, items.length - 1); renderPalette(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); paletteIdx = Math.max(paletteIdx - 1, 0); renderPalette(); }
  else if (e.key === 'Enter') { e.preventDefault(); items[paletteIdx]?.run(); closePalette(); }
  else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
});
paletteOverlay.addEventListener('click', (e) => { if (e.target === paletteOverlay) closePalette(); });

window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(''); }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n' && !paletteOverlay.hidden === false) { e.preventDefault(); openNewRoom(); }
  if (e.key === 'Escape') { closePalette(); newroomOverlay.hidden = true; }
});

window.addEventListener('pagehide', () => poller?.stop());

onSettingsChanged((next) => { settings = next; applyTheme(); });

async function bootstrap(): Promise<void> {
  renderDocsRail();
  settings = await getSettings();
  applyTheme();
  if (!settings.apiKey) {
    setStatus('warn', 'no key');
    showBanner('Add your API key to start chatting.', 'warn', true);
    return;
  }
  setStatus('unknown', 'connecting');
  try {
    const list = await listRooms();
    rooms = list.rooms ?? [];
    renderRooms();
    setStatus('ok', 'online');
    const initial = settings.lastRoomId && rooms.some((r) => roomId(r) === settings!.lastRoomId)
      ? settings.lastRoomId
      : (rooms[0] ? roomId(rooms[0]) : null);
    if (initial) selectRoom(initial);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { setStatus('err', 'unauthorized'); showBanner('API key invalid.', 'err', true); }
    else { setStatus('err', 'offline'); showBanner('Could not reach the chat API.', 'err'); }
  }
}

void bootstrap();
