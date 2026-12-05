# Design Director (data pack)

Industry-matched design direction that seeds UI builds, ahead of the
`frontend-design` taste-skill. This is a **data pack + code director**, not a
prose skill — there is deliberately no `SKILL.md`, so the skill loader does not
auto-inject it. The wiring lives in `backend/agent/design/designDirector.js`
and is called from the system-prompt builder.

## How it fits

```
brief ──▶ designDirector.pickDirection()  ──▶ direction block injected
                (keyword match on 161            (pattern + palette tokens +
                 industry rows)                    font pairing + anti-patterns)
                                          │
                                          ▼
                       frontend-design skill EXECUTES the direction
                                          │
                                          ▼
                       designPreflight enforces the objective gate
```

The director only fires on a **confident UI-product match**; unrecognised or
non-UI briefs fall through to the taste-skill unassisted (today's behaviour).

## Files

- `data/*.csv` — vendored source tables (see `ATTRIBUTION.md`).
- `build-intel.mjs` — regenerates `data/design-intel.json` from the CSVs.
- `data/design-intel.json` — the normalised data the backend loads.

## Regenerate

```
node web/skills/design-director/build-intel.mjs
```

## Kill-switch

Set `DESIGN_DIRECTOR_ENABLED=0` to disable injection (baked in / on by default).

## Follow-ups

- Feed `directionAntiPatterns()` into the review subagent so the reviewer also
  enforces the matched industry's anti-patterns (today the builder self-checks).
- Optionally persist the chosen direction in project context so edits/redesigns
  stay consistent (the upstream "MASTER.md + overrides" pattern).
