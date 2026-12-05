export type ApiBasePreset = 'production' | 'localhost' | 'custom';

export type ThemePref = 'system' | 'light' | 'dark';

export type Settings = {
  apiKey: string;
  apiBase: string;
  apiBasePreset: ApiBasePreset;
  lastRoomId?: string;
  notifications: boolean;
  sound: boolean;
  theme: ThemePref;
  showTimestamps: boolean;
  enterToSend: boolean;
};

export const PRESET_BASES: Record<Exclude<ApiBasePreset, 'custom'>, string> = {
  production: 'https://api.codebase.design',
  localhost: 'http://localhost:3001',
};

const DEFAULTS: Settings = {
  apiKey: '',
  apiBase: PRESET_BASES.production,
  apiBasePreset: 'production',
  notifications: false,
  sound: false,
  theme: 'system',
  showTimestamps: true,
  enterToSend: true,
};

export async function getSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(DEFAULTS);
  return { ...DEFAULTS, ...stored } as Settings;
}

export async function setSettings(patch: Partial<Settings>): Promise<void> {
  await chrome.storage.local.set(patch);
}

export async function clearAuth(): Promise<void> {
  await chrome.storage.local.remove(['apiKey']);
}

export function onSettingsChanged(cb: (next: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== 'local') return;
    const touched = Object.keys(changes).some((k) => k in DEFAULTS);
    if (!touched) return;
    void getSettings().then(cb);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
