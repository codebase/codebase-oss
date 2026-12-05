// Runtime detection — the only place in `web/` that knows whether we're
// running inside a Tauri WebView, a desktop OS, or a mobile OS.
//
// Detection is gated behind NEXT_PUBLIC_TAURI_RUNTIME_ENABLED so a flag flip
// in production cannot accidentally route browser users down Tauri-only paths.

export type Runtime = 'web' | 'tauri-desktop' | 'tauri-mobile';
export type Platform = 'browser' | 'macos' | 'windows' | 'linux' | 'ios' | 'android';

const FLAG_VAR = 'NEXT_PUBLIC_TAURI_RUNTIME_ENABLED';

function isFlagEnabled(): boolean {
  return process.env[FLAG_VAR] === 'true';
}

function readQueryParam(name: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

function readUserAgent(): string {
  if (typeof navigator === 'undefined') return '';
  return navigator.userAgent || '';
}

function hasTauriGlobal(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__,
  );
}

function classifyPlatformFromUA(ua: string): Platform {
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos';
  if (/Windows NT/i.test(ua)) return 'windows';
  if (/Linux/i.test(ua)) return 'linux';
  return 'browser';
}

export function getRuntime(): Runtime {
  if (!isFlagEnabled()) return 'web';

  const queryRuntime = readQueryParam('runtime');
  const tauriPresent = hasTauriGlobal();
  const isTauri = queryRuntime === 'tauri' || tauriPresent;
  if (!isTauri) return 'web';

  const queryPlatform = readQueryParam('platform');
  if (queryPlatform === 'ios' || queryPlatform === 'android') return 'tauri-mobile';
  if (queryPlatform === 'macos' || queryPlatform === 'windows' || queryPlatform === 'linux') {
    return 'tauri-desktop';
  }

  const platformFromUA = classifyPlatformFromUA(readUserAgent());
  if (platformFromUA === 'ios' || platformFromUA === 'android') return 'tauri-mobile';
  return 'tauri-desktop';
}

export function getPlatform(): Platform {
  if (!isFlagEnabled()) return 'browser';

  const queryPlatform = readQueryParam('platform');
  if (
    queryPlatform === 'macos' ||
    queryPlatform === 'windows' ||
    queryPlatform === 'linux' ||
    queryPlatform === 'ios' ||
    queryPlatform === 'android'
  ) {
    return queryPlatform;
  }

  return classifyPlatformFromUA(readUserAgent());
}

export function isNative(): boolean {
  return getRuntime() !== 'web';
}

export function isTauri(): boolean {
  return isNative();
}
