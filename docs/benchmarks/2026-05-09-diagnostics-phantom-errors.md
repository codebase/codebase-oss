# Diagnostics injection is firing on phantom scaffold errors (2026-05-09)

The N=10 sweep with the new diagnostics telemetry log
(`n10-diag-telemetry-2026-05-09`) overturned yesterday's deep-dive
conclusion — **and immediately surfaced a worse problem**.

## Headline

The diagnostics consumer:

- Fires **36 times** in 60 builds (not zero)
- Injects reminders into **34 of 36** firings (94%)
- **33 of 34 reminders are exactly 350 chars** — the formatter
  output for the same recurring 2 errors

Those 2 recurring errors come from the scaffold itself, **not the
model's edits**:

```
error TS2688: Cannot find type definition file for 'testing-library__jest-dom'.
error TS6305: Output file 'vite.config.d.ts' has not been built from
              source file 'vite.config.ts'.
```

Reproducible by running `npx tsc --noEmit` in
`web/scaffolding/scaffold-react` against a fresh checkout. **No model
needed.**

## Why this matters

The consumer's job is to surface errors caused by the model's edit so
the model fixes them on the next turn. Instead, every successful edit
on a TypeScript scaffold triggers a postEdit run that finds these
two pre-existing errors and tells the model:

> [Diagnostics] tsc --noEmit reports 2 errors. Fix these in your
> next edit before claiming the build is done

The model is being blamed for errors it didn't introduce. It then:

1. Tries to run `npm install typescript` (refused by install guard,
   logged in `2026-05-09-sweep-trace-deep-dive.md` §2)
2. Or chases the phantom errors via further edits (driving up
   tools-per-build)
3. Or just adds noise that lengthens the conversation and burns cache

This explains the per-cell numbers I couldn't account for at first:

| cell | C_prior elapsed | D_telem elapsed | tools | cost |
|------|-----------------|-----------------|-------|------|
| MiniMax-direct × react | 67.9s | 90.7s (+33%) | 7.4 → 11.9 | $0.022 → $0.052 |
| MiniMax-direct × vanilla | 79.7s | 81.2s | 15.4 → 19.2 | $0.066 → $0.076 |

Both arms had `FEATURE_DIAGNOSTICS_INJECTION=true`. The only code
delta between C_prior and D_telem is the new info log line. So the
nominal +136% cost on highspeed-react is N=10 noise.

But it's noise around the **wrong baseline**: both arms suffered the
phantom-error injection. The "diagnostics costs nothing" reading we
took yesterday from C_prior was hiding 34 useless reminder injections
buried in the conversation.

The 350-char reminder costs ~120 input tokens on every model turn
that follows. Across 60 builds × ~6 firings/react build × 5+ turns
each, that's substantive. Every TS scaffold build is paying for a
noisy, wrong reminder.

## Two bugs, one symptom

### Bug 1: scaffold-react ships with broken tsconfig

Run `npx tsc --noEmit` in `web/scaffolding/scaffold-react`:

```
error TS2688: Cannot find type definition file for 'testing-library__jest-dom'.
error TS6305: Output file 'vite.config.d.ts' has not been built from source file 'vite.config.ts'.
```

The `testing-library__jest-dom` type is an implicit type library the
scaffold's tsconfig doesn't actually need at build time but tsc's
auto-discovery sweeps `node_modules/@types/` and misses this one.
Either install `@types/testing-library__jest-dom` or set an explicit
`"types": []` in tsconfig.

The TS6305 is a project-references conflict. `vite.config.ts` is in
both the main tsconfig's `include` and `tsconfig.node.json`'s
`include` (the latter is composite). Fix is to drop `vite.config.ts`
from the main tsconfig — it belongs only in the project reference.

### Bug 2: diagnostics consumer doesn't filter pre-existing errors

Even after Bug 1 is fixed, the consumer is structurally fragile:
*any* future scaffold or *any* user-supplied codebase with known-
acceptable warnings will trip the same trap. The consumer surfaces
all errors, not just errors **introduced by the most recent edit**.

Fix: snapshot the baseline error set at session start (before the
model edits anything), and on each invocation only inject errors
that **don't appear in the baseline**. Errors that were already
there are not the model's problem.

Two-line change to `diagnosticsRunner.js`'s factory:

```js
let baselineErrors = null; // captured on first invocation

return async function tscPostEdit({ ... }) {
  // ...existing skip checks...
  const result = await runTsc({...});
  const allErrors = parseTscErrors(result);

  if (baselineErrors === null) {
    // First call — establish baseline. Don't inject anything; the
    // model's edit might also have caused errors but we conservatively
    // treat all current errors as pre-existing.
    baselineErrors = new Set(allErrors);
    return null;
  }

  const newErrors = allErrors.filter((e) => !baselineErrors.has(e));
  return formatTscReminder({ ...result, errorLines: newErrors }, opts);
}
```

Slightly subtler: ideally take the baseline once at *session start*
(before any model edit) rather than on first postEdit invocation, so
edits in the very first turn don't get a free pass. That requires a
session-init hook the agent loop doesn't currently have. The simpler
"baseline on first invocation" works for now — the very first edit's
new errors will leak through, but every edit after that gets correct
attribution.

## Other findings from this sweep

### Outcomes: 59/60 completed, 1 qa_failed

The single non-completion was `Qwen3.6-35B-A3B-FP8 / scaffold-vanilla
/ run 2`:

```
outcome    : qa_failed (not crashed)
tools      : 19   (cell mean: 12.5)
shell      : 2
read_file  : 13
write_file : 0   ← never wrote a file
edit_file  : 4
files_touched : 3
elapsed    : 34.8s
repair     : 0
```

Different shape from the prior `Qwen35B vanilla` crash documented in
`2026-05-08-qwen35b-crash-triage.md` (43 tools, 22 turns, governor
stop). This one finished fast (34.8s) but the QA validator rejected
it. With 0 write_files and 4 edit_files, the model edited the
scaffold but didn't add the new files the prompt requested. The
validator's file-existence check noticed.

`qa_failed` is the right outcome — the build technically completed
but didn't satisfy the prompt. Not a guard failure; the system
correctly classified a low-quality output. Could investigate further
but with N=10 it's a sample-of-one.

### The MiniMax-direct × vanilla cell churns more than it should

15 → 19 tools per build for a "Recent visits widget" task. Reading
across cells, the model needs ~7-8 tools max for this kind of work
(see Qwen35B × vanilla at 12.5). The +5-7 extra tools per build on
MiniMax-direct correlate with the diagnostics churn pattern: model
sees a phantom error, tries to fix, edits, gets another phantom
error, etc. Bug 2's fix should compress this cell's tool count.

## Updated picture of session impact

| Change | Empirical claim before today | Updated reality |
|---|---|---|
| Cache boundary split | ✅ Real win, 80%+ hit rate | Unchanged |
| Read-before-edit invariant | ✅ 1 hit in 60, real value | Unchanged |
| Diagnostics injection | 🟡 "Unknown / maybe never fires" | 🔴 **Fires constantly on phantom scaffold errors. Net negative.** |
| Package-install guard | ✅ Zero install spirals | Unchanged |
| Per-model sampler settings | 🟡 Mixed signal | Unchanged |

**Diagnostics injection moves from "neutral pending data" to "actively
harmful until baseline-filter ships."** The consumer is currently
poisoning every TS-scaffold build with garbage reminders the model
takes seriously.

## Recommendation

Two PRs:

1. **Fix scaffold-react tsconfig** — single-commit, 5-minute change.
   Removes the two pre-existing errors at the source.

2. **Add baseline-error filter to diagnostics consumer** — small,
   focused. Prevents the same class of bug from recurring on any
   future scaffold or user-supplied codebase. With both shipped, the
   feature finally does what it was advertised to do.

Then re-run N=10 sweep to confirm the per-build tool count drops on
TS-scaffold cells and the diagnostics fire rate aligns with actual
model-introduced errors (probably very low — the models are decent
at TS).

Until both ship: consider flipping `FEATURE_DIAGNOSTICS_INJECTION`
back to `false` for production. The current state costs tokens for
no benefit.
