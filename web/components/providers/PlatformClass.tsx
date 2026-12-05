'use client';

import { useEffect } from 'react';

// Adds `.is-ios` / `.is-tauri` to <html> once on mount so the iOS HIG section
// in globals.css can target the shell without re-rendering. Detection is
// best-effort and intentionally lighter than `lib/runtime/detect.ts`:
//   - is-ios: iPhone/iPad/iPod UA, `?platform=ios` query (set by the Tauri
//     iOS launcher in tauri/dist/index.html), or iPad-on-Safari running in
//     desktop mode (MacIntel + maxTouchPoints>1).
//   - is-tauri: Tauri's WKWebView injects __TAURI_INTERNALS__ on every page.
//
// Unlike `getPlatform()`, this is NOT gated on NEXT_PUBLIC_TAURI_RUNTIME_ENABLED
// — HIG-compliant CSS should also apply when iOS users hit the marketing site
// in mobile Safari, not just inside the Tauri shell.
export function PlatformClass() {
  useEffect(() => {
    const html = document.documentElement;

    const ua = navigator.userAgent || '';
    let isIOS = /iPhone|iPad|iPod/i.test(ua);
    if (
      !isIOS &&
      navigator.platform === 'MacIntel' &&
      typeof navigator.maxTouchPoints === 'number' &&
      navigator.maxTouchPoints > 1
    ) {
      isIOS = true;
    }
    if (!isIOS) {
      try {
        if (new URLSearchParams(window.location.search).get('platform') === 'ios') {
          isIOS = true;
        }
      } catch {
        // URLSearchParams should never throw on a real Location, but the
        // catch keeps SSR/edge-case environments from blowing up the layout.
      }
    }
    if (isIOS) html.classList.add('is-ios');

    // `.is-touch` covers every finger-driven device, Android included. The
    // rules that are about the pointer rather than about Safari — 44px tap
    // targets, touch-action, the input legibility floor — hang off this, so
    // Android phones stop inheriting the desktop treatment. A class rather
    // than a bare `@media (pointer: coarse)` because that media feature is
    // not reliably emulated, which makes the rules untestable in CI.
    const coarse =
      (typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 0) ||
      (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
    if (coarse) html.classList.add('is-touch');

    if ('__TAURI_INTERNALS__' in window) html.classList.add('is-tauri');

    // Effects run only after React has committed hydration. Cypress and other
    // browser clients can use this marker instead of guessing from readyState.
    html.dataset.hydrated = 'true';
  }, []);

  return null;
}
