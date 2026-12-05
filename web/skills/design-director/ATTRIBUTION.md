# Attribution

The design-intelligence data in `data/` (industry reasoning, colour palettes,
and font pairings) is harvested and adapted from:

**ui-ux-pro-max-skill** — https://github.com/nextlevelbuilder/ui-ux-pro-max-skill
Licensed **MIT**, © 2024 Next Level Builder.

## What we use and what we changed

- We vendor three of the source CSV tables — `ui-reasoning.csv` (161 industry
  rows), `colors.csv` (192 palettes), `typography.csv` (74 font pairings) — and
  normalise them to `data/design-intel.json` via `build-intel.mjs`.
- We **drop** the upstream Python/BM25 search engine and CLI installer. The
  Codebase build pipeline already classifies build intent, so a lightweight
  keyword match in `backend/agent/design/designDirector.js` selects the row.
- Font recommendations are surfaced as font *names* for `next/font` self-hosting
  (the preview sandbox has no outbound font network); the upstream Google Fonts
  `@import` strings are intentionally not emitted.

The MIT licence permits this use with attribution. This file is that attribution.
