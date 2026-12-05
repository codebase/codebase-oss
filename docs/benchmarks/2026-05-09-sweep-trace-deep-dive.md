# Sweep trace deep-dive — corrected-prompt N=10 (2026-05-09)

A morning-after look through the JSONL traces of the
`n10-corrected-vanilla-prompt-2026-05-08-2026-05-08T23-32-00`
sweep. Looking past the aggregate per-cell numbers to read the
actual events the harness recorded.

## Findings that change prior claims

### 1. Diagnostics injection has fired ZERO times in 60 builds — actually probably more, but we couldn't tell

Yesterday's "[Diagnostics] tsc" string match was a **false positive**:
the word "Diagnostics" appears in the system prompt that gets dumped
into every `CONVERSATION.md` file-created event payload. The actual
postEdit-injected reminder uses the same phrase, but my grep matched
the system prompt copy of it.

Confirmed via `STEERING_MESSAGES` event audit: only `source` values
seen across all 60 traces are `frontier` (preview-runtime errors)
and `glue` (intent narration). **Zero `source: "post-edit"` events.**

Did the consumer not fire, or fire and find clean code every time?
We don't know — the runner only logged on FAILURE (warn on tsc
spawn error). Successful tsc runs returning `null` reminders were
silent.

**Action:** added an info log on every consumer invocation
(`9ae9180a`). Next sweep will distinguish "fired-and-clean" from
"never-fired."

This invalidates the ~20% improvement I claimed for diagnostics
injection in `2026-05-08-recommended-samplers-AB.md`. With a fire
rate of zero (or unknown), that improvement was N=10 noise. Whatever
small win the prior A/B showed must have come from somewhere else
or was just sample variance.

### 2. Read-before-edit guard is catching real misbehavior — corrects a prior claim

Run 3 of MiniMax-M2.7 codebase × scaffold-react fired a read-before-edit
rejection. Trace event:

```
{"toolName":"write_file","result":"Error: src/App.tsx was not read in
this turn. Use read_file before edit_file or write_file.","success":false}
```

The model attempted to overwrite `src/App.tsx` (a scaffold file,
already on disk) without reading it first. The guard refused,
forcing the model to re-read the existing content before writing.
Without the guard, the model would have written based on its
hallucinated mental model of the file.

I called read-before-edit "neutral, no measurable effect" in
yesterday's audit retrospective. **That was wrong.** It IS catching
things — just rarely. 1 hit in 60 builds = ~1.7%. At production
scale (thousands of builds/day) that's potentially dozens of
stale-context overwrites prevented per day.

### 3. MiniMax-direct produces genuinely high-quality output on the corrected vanilla prompt

I read the full `home.js` content from `MiniMax-M2.7-highspeed × vanilla
× run 1`. The model delivered:

- A `Visit` typedef with `path`, `title`, `timestamp`
- `recordVisit(path, title)` with deduplication (removes existing
  entry for same path, prepends new) and 5-entry cap
- `getRecentVisits()` getter
- `formatTime(ts)` helper with smart relative time
  ("just now" / "5m ago" / "3h ago" / "2d ago")
- Subscribes to `route:entered` custom event from the scaffold's
  router (this exists in the scaffold; the model correctly
  identified the integration point)
- Excludes the home page from being recorded ("/" path skipped)
- Renders a `<ul>` with `<a href="#/path">title</a>` + relative time
- Records the home page itself on first load
- Returns a disposer that removes the event listener

This is idiomatic, well-structured, handles edge cases. The model:
1. Read `storage.js` / `dom.js` / `router.js` to understand the
   existing patterns
2. Used existing helpers (`el`, `mount`, `storage.get`/`set`)
3. Matched the file's `@ts-check` + JSDoc style
4. Wrote production-quality logic

Not a phoned-in answer. Suggests the per-model sampler settings (temp
1.0 + top_p 0.95) are working for MiniMax on this kind of prompt.

## Findings that confirm the install-guard win

### The model tried to run tsc itself — guard refused correctly

In `/tmp/sweep-n10-fixed.log`:

```
{"level":"info","module":"ScaffoldCommandGuard","msg":"Refused
scaffold-agnostic command","scaffoldId":"scaffold-vanilla",
"projectType":"static","command":"npm install typescript --no-save
2>&1 | tail -3 && npx tsc --noEmit","pattern":"npm install <pkg>"}
```

The model wanted to install typescript and run tsc itself —
exactly the pattern the install guard was built to refuse. It
caught it. Refusal message points the model at editing
`package.json` and running bare `npm install`, or fixing source
directly.

This is interesting because it suggests the model's "I want to
verify with tsc" instinct is real. The diagnostics-injection
feature was supposed to do this for the model automatically, but
since it's silent, the model is trying to do it manually and
getting blocked. **Worth revisiting after the next sweep with
proper diagnostics telemetry — if the consumer is firing and the
model still tries to run tsc, that's a UX problem (the reminder
isn't useful enough to stop the manual attempt).**

### Zero npm-install spirals across all 60 builds

The previous N=10 sweep had 2/10 react outliers (223s, 478s) on
`MiniMax-M2.7 × codebase × react` driven by `npm install typescript`
spirals. The corrected sweep has zero. Combined with the
"refused npm install" log line above, this is concrete evidence
that the install guard kills this failure class for free models on
the OpenAI-protocol path.

## What I still can't tell from the traces

### How much of the elapsed-time variance is model behavior vs harness

Across same-model × same-scaffold × same-prompt cells the elapsed
stdev is sometimes 30-50% of the mean. With N=10 and the stdev that
wide, distinguishing a real 10% improvement from noise is impossible.
Would need N=30+ per cell to claim small effects.

### Whether the model's "completed" claim matches the actual built artifact

The harness reports `outcome=completed` if the validator's file-
existence checks pass, not if the requested feature works. I
verified by spot-reading one home.js content; the model delivered.
But that's anecdotal. A rigorous content check would require either:
- A semantic validator (does the file include `localStorage.setItem`?
  Does it include a list rendering of recent visits?)
- A browser-side smoke test (load the preview, navigate, check the
  widget appears)

Both exist in the platform but aren't part of the test-build sweep
harness. Worth wiring once we have a stable matrix.

### How much variance is real

Same git SHA, same react prompt — `MiniMax-M2.7 × codebase × react`
went from 50.5s mean (B sweep) to 86.3s mean (C sweep). N=10 noise.
We claim wins with confidence intervals tighter than that. The
sweep harness would benefit from a "run N=10, also run a
historical-rerun N=10 control" mode so every claimed delta can be
sanity-checked against a no-change baseline at the same time-of-day.

## Updated summary of session impact

| Change | Source | Empirical evidence after deep-dive |
|--------|--------|-----|
| Cache boundary split | CC pattern | ✅ Real win — 80%+ cache hit rate confirmed in original validation; not re-checked here |
| Read-before-edit invariant | CC + codebase-cli v2 | ✅ **Updated: REAL VALUE.** 1 hit in 60 builds caught a real overwrite-without-read attempt |
| Diagnostics injection | CC + codebase-cli pattern | 🟡 **Updated: UNKNOWN.** Telemetry was missing; we couldn't tell if it fires. Added log; next sweep will tell |
| Package-install guard | homegrown | ✅ Real win — zero install spirals in 60 builds, model attempt refused with clear log |
| Per-model sampler settings | model cards | 🟡 Mixed signal at N=10; sample output quality looks good but no clean A/B |
| Pricing helper + Anthropic cost-cap fix | incidental | ✅ Real bug fix — semantic correction |
| `buildRepairPrompt` extraction | pi-mono §8 Task 1 | 🟡 Pure refactor; no behavior change |

## Recommendation

**Run the next sweep after the diagnostics telemetry log lands** so we
can definitively answer the fire-rate question. Today's sweep was
already $0.42 — another one is the same. The question "is the
diagnostics feature actually doing anything?" is foundational to all
the cost-attribution work going forward.

If the next sweep shows the consumer fires routinely but tsc returns
clean (model writes type-safe code first try), the consumer is
mostly a no-op for these models on these prompts and we should
either (a) make it more aggressive (warn on warnings, not just
errors), (b) trigger less frequently to save the 1-3s wall-time
per edit, or (c) deprecate it.

If the next sweep shows the consumer fires and finds errors but
the reminder isn't reaching the model effectively, that's a
different fix.
