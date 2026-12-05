# DOX: Scaffolding

## Purpose

- Own starter templates copied into generated projects and their local rules, context, manifests, and validation assets.

## Ownership

- Each scaffold may contain its own `AGENTS.md`, `RULES.md`, and `CONTEXT.md`; those files control generated-project behavior inside that scaffold. The prompt carries `CONTEXT.md`, `DESIGN.md` (optional) and `RULES.md` whole, under the caps in `backend/agent/systemPrompt.js` (`USER_CONTEXT_FILES`); a test fails when a shipped file would be truncated.
- App scaffolds carry their design as tokens in one stylesheet (`styles/tokens.css`, `src/index.css`, `styles/tailwind.css`) plus a "one file to retheme" section in `CONTEXT.md`; only the game scaffolds ship a `DESIGN.md` (genre feel: colour roles, sound language, session shape).
- Starter copy is neutral (`Starter`, `Overview`) and a generated app is never branded with the platform's name; every `RULES.md` states that rule once.
- Backend scaffold selection/build logic lives under `web/backend/`.

## Local Contracts

- A scaffold must be drop-in-ready: manifest entry files must exist, instructions must match the files, and lint/check commands must be realistic.
- A directory whose manifest lists `presets` (e.g. `scaffold-3d`) is a shared engine, not a scaffold: each `presets/<name>/` holds the genre-specific files that are overlaid onto a copy of the base at project creation, and the routing id → preset mapping lives in `web/backend/services/scaffoldPresets.js`.
- Shared code lives once in `_kit/`: the `codebase:check` runner and its rule modules (`_kit/check/`), and the helper files several scaffolds ship (`_kit/game/`, `_kit/preview/`). A manifest lists the rules it runs under `check.rules` and the helpers it receives under `kit.files`; both are copied into a project when it is created. A scaffold directory never carries a copy of a kit file, and each `.codebase/codebase-check.mjs` is the same four-line stub.
- Scaffold checks must reject deterministic source patterns that produce visibly broken previews, not only missing files and package drift. A new check is a rule module in `_kit/check/rules/<id>.mjs` with options, listed by the manifests it applies to; `web/scripts/scaffold-kit.test.mjs` fails on an unlisted module or an unknown id.
- Do not mark `node_modules` or generated artifacts as required source entry files unless the scaffold intentionally ships preinstalled modules.
- Keep onchain/payment scaffolds explicit about keys, contracts, chains, and user wallet custody.
- Base scaffolds must preserve both operator and project ERC-8021 Builder Codes, deduplicating them rather than replacing either party's attribution.

## Work Guidance

- Update scaffold docs and manifests together.
- Keep scaffold instructions concise enough for an agent to follow after the template is copied.
- Prefer real `CONTEXT.md` and `RULES.md` files over relying on implicit template knowledge.

## Verification

- Before pushing a scaffold or kit change, run the health suite for what you touched from `web/`:
  `node scripts/eval-scaffolds.mjs --suite health --changed origin/dev` (a change under `_kit/` or to the schema runs every scaffold). It stages each scaffold as a project receives it and runs `npm ci` → check → typecheck → build → browser play (games, when Chromium is installed: `npx playwright install chromium`). Add `--record` to stamp `lastTestedAt/Sha/Stages` into the manifests; only stages that ran and passed are recorded, so a stamp without `play` or `install` means exactly that.
- Run the backend scaffold smoke suite (`cd backend && npx vitest run tests/scaffoldSmoke.test.ts tests/checkRunner.test.ts`) and the zero-dependency script suites (`node scripts/scaffold-kit.test.mjs` and the per-tier ones).
- A scaffold directory is not a runnable project (kit files are copied in at creation). To try one by hand, stage it: `node scripts/eval-scaffolds.mjs --suite health --only <id> --quick`, or `stageScaffold` from `backend/agent/scaffoldManifest.js`.

## Child DOX Index

- Existing scaffold-local `AGENTS.md` files own their individual template behavior.
