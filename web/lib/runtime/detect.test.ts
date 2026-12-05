// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { getRuntime, getPlatform, isNative, isTauri } from './detect';

const ORIGINAL_UA = navigator.userAgent;

function setLocation(search: string): void {
  // jsdom URL setter — query-only mutation via history.replaceState
  window.history.replaceState({}, '', `/${search}`);
}

function setUserAgent(ua: string): void {
  Object.defineProperty(navigator, 'userAgent', {
    value: ua,
    configurable: true,
  });
}

function setTauriGlobal(present: boolean): void {
  if (present) {
    (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__ = {};
  } else {
    delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__;
  }
}

beforeEach(() => {
  setLocation('');
  setTauriGlobal(false);
  setUserAgent(ORIGINAL_UA);
  vi.unstubAllEnvs();
});

afterEach(() => {
  setUserAgent(ORIGINAL_UA);
  setTauriGlobal(false);
  vi.unstubAllEnvs();
});

describe('getRuntime', () => {
  it("returns 'web' when the runtime flag is unset", () => {
    expect(getRuntime()).toBe('web');
  });

  it("returns 'web' when the runtime flag is 'false'", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'false');
    expect(getRuntime()).toBe('web');
  });

  it("returns 'web' when flag is on but no Tauri signal is present", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    expect(getRuntime()).toBe('web');
  });

  it("returns 'tauri-desktop' when query runtime=tauri and platform=macos", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri&platform=macos');
    expect(getRuntime()).toBe('tauri-desktop');
  });

  it("returns 'tauri-desktop' for windows query platform", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri&platform=windows');
    expect(getRuntime()).toBe('tauri-desktop');
  });

  it("returns 'tauri-mobile' for ios query platform", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri&platform=ios');
    expect(getRuntime()).toBe('tauri-mobile');
  });

  it("returns 'tauri-mobile' for android query platform", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri&platform=android');
    expect(getRuntime()).toBe('tauri-mobile');
  });

  it("falls back to UA when query platform is missing — iPhone UA", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri');
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) ...');
    expect(getRuntime()).toBe('tauri-mobile');
  });

  it("falls back to UA when query platform is missing — Android UA", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri');
    setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) ...');
    expect(getRuntime()).toBe('tauri-mobile');
  });

  it("defaults to tauri-desktop for an unrecognized desktop UA when in Tauri", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri');
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/120.0');
    expect(getRuntime()).toBe('tauri-desktop');
  });

  it("__TAURI_INTERNALS__ alone is sufficient signal even without query param", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setTauriGlobal(true);
    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) ...');
    expect(getRuntime()).toBe('tauri-desktop');
  });
});

describe('getPlatform', () => {
  it("returns 'browser' when the runtime flag is off", () => {
    setLocation('?platform=ios'); // ignored when flag off
    expect(getPlatform()).toBe('browser');
  });

  it('reads platform from query param when flag is on', () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    for (const p of ['macos', 'windows', 'linux', 'ios', 'android'] as const) {
      setLocation(`?platform=${p}`);
      expect(getPlatform()).toBe(p);
    }
  });

  it('falls back to UA classification when query param is missing', () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');

    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
    expect(getPlatform()).toBe('ios');

    setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7)');
    expect(getPlatform()).toBe('android');

    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)');
    expect(getPlatform()).toBe('macos');

    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    expect(getPlatform()).toBe('windows');

    setUserAgent('Mozilla/5.0 (X11; Linux x86_64)');
    expect(getPlatform()).toBe('linux');
  });

  it("returns 'browser' for an unrecognized UA when flag is on", () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setUserAgent('Curl/8.0');
    expect(getPlatform()).toBe('browser');
  });
});

describe('isNative / isTauri', () => {
  it('both return false when flag is off', () => {
    expect(isNative()).toBe(false);
    expect(isTauri()).toBe(false);
  });

  it('both return true under a Tauri runtime', () => {
    vi.stubEnv('NEXT_PUBLIC_TAURI_RUNTIME_ENABLED', 'true');
    setLocation('?runtime=tauri&platform=macos');
    expect(isNative()).toBe(true);
    expect(isTauri()).toBe(true);
  });
});
