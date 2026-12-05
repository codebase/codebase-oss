import { getSettings, setSettings, clearAuth, PRESET_BASES, type ApiBasePreset, type ThemePref } from '../lib/storage';
import { ping } from '../lib/client';
import { DOCS_LINKS } from '../lib/docs';
import { $, fingerprint, isLikelyValidShape } from '../lib/util';

const apiBaseInput = $<HTMLInputElement>('#apiBase');
const apiKeyInput = $<HTMLInputElement>('#apiKey');
const saveBtn = $<HTMLButtonElement>('#save');
const testBtn = $<HTMLButtonElement>('#test');
const testConnectedBtn = $<HTMLButtonElement>('#testConnected');
const signOutBtn = $<HTMLButtonElement>('#signOut');
const statusEl = $<HTMLSpanElement>('#status');
const status2El = $<HTMLSpanElement>('#status2');
const connectionPill = $<HTMLSpanElement>('#connection-pill');
const connectionLabel = $<HTMLSpanElement>('.conn-label', connectionPill);
const connectionDot = connectionPill.querySelector('.dot') as HTMLSpanElement;
const docsList = $<HTMLUListElement>('#docs');
const versionEl = $<HTMLSpanElement>('#version');
const signedOutEl = $<HTMLDivElement>('#signed-out');
const signedInEl = $<HTMLDivElement>('#signed-in');
const keyFpEl = $<HTMLElement>('#keyFingerprint');
const mintKeyLink = $<HTMLAnchorElement>('#mintKey');
const sourceLink = $<HTMLAnchorElement>('#sourceLink');
const reportBugLink = $<HTMLAnchorElement>('#reportBug');

const presetRadios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="apiBasePreset"]'));
const prefNotifications = $<HTMLInputElement>('#pref-notifications');
const prefSound = $<HTMLInputElement>('#pref-sound');
const prefTimestamps = $<HTMLInputElement>('#pref-timestamps');
const prefEnter = $<HTMLInputElement>('#pref-enter');
const prefTheme = $<HTMLSelectElement>('#pref-theme');

function setStatus(target: HTMLSpanElement, text: string, kind: 'ok' | 'err' | 'warn' | '' = ''): void {
  target.textContent = text;
  target.className = `status ${kind}`.trim();
}

function setConnection(state: 'unknown' | 'ok' | 'err' | 'warn', label: string): void {
  connectionDot.className = `dot ${state === 'ok' ? 'ok' : state === 'err' ? 'err' : state === 'warn' ? 'warn' : ''}`.trim();
  connectionLabel.textContent = label;
}

function applyPreset(preset: ApiBasePreset): void {
  for (const r of presetRadios) r.checked = r.value === preset;
  if (preset !== 'custom') {
    apiBaseInput.value = PRESET_BASES[preset];
    apiBaseInput.readOnly = true;
  } else {
    apiBaseInput.readOnly = false;
  }
}

function detectPreset(base: string): ApiBasePreset {
  if (base === PRESET_BASES.production) return 'production';
  if (base === PRESET_BASES.localhost) return 'localhost';
  return 'custom';
}

function applyTheme(pref: ThemePref): void {
  if (pref === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', pref);
}

async function refreshConnection(base: string, hasKey: boolean): Promise<void> {
  if (!hasKey) { setConnection('warn', 'no key'); return; }
  setConnection('unknown', 'checking…');
  const res = await ping(base);
  if (res.ok) setConnection('ok', 'reachable');
  else setConnection('err', `unreachable (${res.detail ?? '?'})`);
}

function renderDocsRail(): void {
  docsList.innerHTML = '';
  for (const link of DOCS_LINKS) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = link.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = link.label;
    li.appendChild(a);
    docsList.appendChild(li);
  }
}

function showSignedIn(key: string): void {
  signedOutEl.hidden = true;
  signedInEl.hidden = false;
  keyFpEl.textContent = fingerprint(key);
}

function showSignedOut(): void {
  signedOutEl.hidden = false;
  signedInEl.hidden = true;
  apiKeyInput.value = '';
}

async function init(): Promise<void> {
  renderDocsRail();
  const s = await getSettings();
  versionEl.textContent = chrome.runtime.getManifest().version;

  // Mint-a-key link points to the API base host (http://localhost:3001 for dev,
  // https://app.codebase.design in prod — fall back to /settings#api-keys).
  try {
    const url = new URL(s.apiBase);
    const host = url.host.startsWith('api.') ? url.host.replace(/^api\./, 'app.') : url.host;
    mintKeyLink.href = `${url.protocol}//${host}/settings#api-keys`;
  } catch {
    mintKeyLink.href = 'https://app.codebase.design/settings#api-keys';
  }
  sourceLink.href = 'https://github.com/codebase-foundation/codebase/tree/master/extensions/chrome';
  reportBugLink.href = 'https://github.com/codebase-foundation/codebase/issues/new?labels=extension';

  applyPreset(s.apiBasePreset ?? detectPreset(s.apiBase));
  apiBaseInput.value = s.apiBase;

  prefNotifications.checked = s.notifications;
  prefSound.checked = s.sound;
  prefTimestamps.checked = s.showTimestamps;
  prefEnter.checked = s.enterToSend;
  prefTheme.value = s.theme;
  applyTheme(s.theme);

  if (s.apiKey) showSignedIn(s.apiKey);
  else showSignedOut();

  void refreshConnection(s.apiBase, !!s.apiKey);
}

// Preset → base
for (const r of presetRadios) {
  r.addEventListener('change', () => {
    if (!r.checked) return;
    const preset = r.value as ApiBasePreset;
    if (preset !== 'custom') apiBaseInput.value = PRESET_BASES[preset];
    apiBaseInput.readOnly = preset !== 'custom';
    void setSettings({ apiBasePreset: preset, apiBase: apiBaseInput.value.trim() });
    void refreshConnection(apiBaseInput.value.trim(), !!apiKeyInput.value || !signedInEl.hidden);
  });
}

apiBaseInput.addEventListener('change', () => {
  const trimmed = apiBaseInput.value.trim() || PRESET_BASES.production;
  void setSettings({ apiBase: trimmed, apiBasePreset: detectPreset(trimmed) });
});

saveBtn.addEventListener('click', async () => {
  const key = apiKeyInput.value.trim();
  const base = apiBaseInput.value.trim() || PRESET_BASES.production;
  if (!key) { setStatus(statusEl, 'Paste an API key first.', 'err'); return; }
  if (!isLikelyValidShape(key)) { setStatus(statusEl, "That doesn't look like a valid key.", 'warn'); return; }
  setStatus(statusEl, 'Saving…');
  saveBtn.disabled = true;
  try {
    await setSettings({ apiKey: key, apiBase: base, apiBasePreset: detectPreset(base) });
    showSignedIn(key);
    setStatus(statusEl, 'Saved. Testing…');
    const res = await ping(base);
    if (res.ok) {
      setStatus(status2El, 'Connected.', 'ok');
      setConnection('ok', 'reachable');
    } else {
      setStatus(status2El, `Connected, but ping failed (${res.detail ?? '?'}).`, 'warn');
      setConnection('warn', 'check api base');
    }
  } finally {
    saveBtn.disabled = false;
    setStatus(statusEl, '');
  }
});

testBtn.addEventListener('click', async () => {
  const base = apiBaseInput.value.trim() || PRESET_BASES.production;
  setStatus(statusEl, 'Testing…');
  testBtn.disabled = true;
  try {
    const res = await ping(base);
    setStatus(statusEl, res.ok ? 'Reachable.' : `Unreachable (${res.detail ?? '?'}).`, res.ok ? 'ok' : 'err');
    setConnection(res.ok ? 'ok' : 'err', res.ok ? 'reachable' : 'unreachable');
  } finally {
    testBtn.disabled = false;
  }
});

testConnectedBtn.addEventListener('click', async () => {
  const base = apiBaseInput.value.trim() || PRESET_BASES.production;
  setStatus(status2El, 'Testing…');
  testConnectedBtn.disabled = true;
  try {
    const res = await ping(base);
    setStatus(status2El, res.ok ? 'Reachable.' : `Unreachable (${res.detail ?? '?'}).`, res.ok ? 'ok' : 'err');
    setConnection(res.ok ? 'ok' : 'err', res.ok ? 'reachable' : 'unreachable');
  } finally {
    testConnectedBtn.disabled = false;
  }
});

signOutBtn.addEventListener('click', async () => {
  await clearAuth();
  showSignedOut();
  setStatus(status2El, '');
  setConnection('warn', 'no key');
});

prefNotifications.addEventListener('change', async () => {
  if (prefNotifications.checked) {
    const level = await new Promise<string>((resolve) => {
      try { chrome.notifications.getPermissionLevel((l) => resolve(l)); }
      catch { resolve('granted'); }
    });
    if (level !== 'granted') {
      prefNotifications.checked = false;
      setStatus(statusEl, 'Allow notifications in Chrome settings to enable this.', 'warn');
      return;
    }
  }
  await setSettings({ notifications: prefNotifications.checked });
});
prefSound.addEventListener('change', () => setSettings({ sound: prefSound.checked }));
prefTimestamps.addEventListener('change', () => setSettings({ showTimestamps: prefTimestamps.checked }));
prefEnter.addEventListener('change', () => setSettings({ enterToSend: prefEnter.checked }));
prefTheme.addEventListener('change', () => {
  const v = prefTheme.value as ThemePref;
  applyTheme(v);
  void setSettings({ theme: v });
});

void init();
