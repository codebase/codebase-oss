# Changelog

All notable changes to the Codebase Chat extension. Newest at the top.

## [0.1.0] — 2026-05-03 — Initial public side-load build

### Added

- Manifest V3 surface: popup (easy mode), side panel (advanced mode), options
  page, and a short-lived service worker.
- Procedurally generated brand icons (16 / 32 / 48 / 128 px) and an SVG source.
- API-key auth (`x-api-key`) against `/api/v1/chat/*` with configurable API
  base (Production / Localhost / Custom presets).
- Easy popup: room picker, optimistic send with retry-on-fail, message
  grouping, day dividers, avatars, safe markdown rendering, slash-command
  suggestions, status pill.
- Advanced side panel: rooms list with filter, command palette (⌘K) over
  rooms / commands / docs, per-message edit + delete + reactions with
  aggregated counts, member chips with toggle, room-creation dialog, status
  pill, docs rail.
- Background SW: action badge sourced from a per-room unread map,
  `chrome.alarms`-driven badge refresh, onboarding tab on first install,
  notification-click routes to the side panel.
- Preferences: desktop notifications (opt-in), in-browser sound (opt-in),
  follow-system / light / dark theme, show timestamps, Enter-to-send.
- Tests: 35 Vitest cases over markdown, relative time, day buckets, avatar
  derivation, slash parser, store, chat helpers, poller backoff.
- Build pipeline: `npm run release` → procedurally generated icons → Vite
  bundle → custom zero-dependency zip writer → `dist/codebase-chat-extension.zip`.

### Notes

- v0.1 is intentionally chat-only and paste-key. The device-code OAuth flow,
  SSE push, page-context capture, and Firefox build are tracked in the
  `feature-downloads-distribution.md` umbrella spec.
- The extension never asks for `<all_urls>` and ships with `host_permissions`
  scoped to the API base + a localhost-3001 dev origin.
