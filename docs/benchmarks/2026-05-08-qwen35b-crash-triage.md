# Qwen35B vanilla crash triage (2026-05-08)

Single crash from the `n10-corrected-vanilla-prompt-2026-05-08`
sweep. **Governor caught it correctly — not a guard gap.** Worth
documenting so we don't waste time treating it like a new failure
class.

## The run

```
sweep label : n10-corrected-vanilla-prompt-2026-05-08-2026-05-08T23-32-00
model       : Qwen3.6-35B-A3B-FP8 (codebase-qwen, in-house, free)
scaffold    : scaffold-vanilla
prompt      : Add a "Recent visits" widget to the home page that records
              each route the user navigates to in localStorage and shows
              the last 5 in a small list. Wire it up in src/pages/home.js.
elapsed     : 100.4s
outcome     : crashed
files       : 3 (src/visits.js, src/main.js, src/pages/home.js)
in_tokens   : 841,876 cumulative (22 turns)
out_tokens  : 8,307
trace       : /tmp/sweep-n10-corrected-vanilla-prompt-2026-05-08-2026-05-08T23-32-00/
              Qwen3.6-35B-A3B-FP8/scaffold-vanilla-run4.jsonl
```

## Tool-call shape

```
22  turns total (token-usage events)
43  total tool calls
   27  read_file
    7  edit_file        ← 6 of these on src/pages/home.js
    5  write_file
    4  list_files
    0  shell             ← no install spirals; not the run-3 class
```

## What actually happened

The model:

1. Read scaffold files (router, store, storage, home, main) — multiple
   reads per file
2. Created `src/visits.js` — new module for the recent-visits storage
3. Modified `src/main.js` — presumably to import or mount visits.js
4. Tried to edit `src/pages/home.js` to render the recent-visits list
   ... and the edit didn't converge.
5. Re-edited home.js. Didn't converge. Re-edited. Didn't converge.
6. After the **6th** edit on home.js, the governor's
   `MAX_FILE_TOUCHES` rule (`agent/governor.js`) fired and stopped
   the build.

Final error:

```
"Agent stuck: edit_file:src/pages/home.js called 6 times without converging."
errorType: provider_error
code:      PROV-GEN-01
```

## Why "841K input tokens" is misleading

The harness's `inputTokens` counter on `run-end` is the **cumulative
sum across all 22 turns**, not a single-request size. Each turn fits
in the 262K context window. The accumulation is just the conversation
history being re-sent every turn (Qwen35B is on the OpenAI-protocol
path with no `cache_control` honoring, so no caching benefit).

If we were planning around context-window limits this would matter,
but the governor stopped the run before context overflow became the
binding constraint.

## Why this is NOT a guard gap

The package-install guard (`scaffoldCommandGuard.js`'s
`SCAFFOLD_AGNOSTIC_PATTERNS`) is for **shell-command** spirals —
`npm install`, `pnpm add`, `npm cache clean`, etc. This crash had
**zero shell calls**. Different shape, different mitigation.

The governor handled it correctly:
- File-touch counter incremented per `edit_file` / `write_file` /
  `multi_edit` on the same path (`MAX_FILE_TOUCHES = 6`)
- Threshold hit at edit #6 on home.js
- Build aborted with a structured error message naming the loop
- Sweep harness recorded `outcome=crashed` correctly

That's the system working as designed.

## Why the model got stuck

Without diving deeper into the trace's edit content (would need to
serialize the 7 edit_file payloads and diff them), the most likely
causes:

1. **Edit/re-edit drift.** The model wrote home.js once via
   `write_file`, then tried to incrementally `edit_file` to add the
   recent-visits list rendering. Each edit's `old_text` failed to
   match because a previous edit had changed the file shape — model
   re-read, re-edited, repeated. Read-before-edit invariant
   (commit `375aa630`) doesn't help here because the reads were
   landing successfully; it's the edit's `old_text` matching that
   was failing.

2. **Prompt ambiguity for this model.** Qwen35B may have been
   uncertain about where in `home.js` to render the visits list,
   and oscillated between multiple placements.

3. **Model-quality variance.** N=1 crash out of 10 vanilla runs.
   Not a systematic failure; could be the same model on a different
   day / different sample doesn't crash.

## Should we change anything?

**No production change needed today.** The governor caught it, the
sweep harness reported it, the user (in production) would see a
clear "Agent stuck" error and could retry or reduce scope.

But there are improvements worth tracking:

1. **`edit_file` better diagnostics on `old_text` mismatch.** The
   tool already gives a "preview" of the file when match fails. Could
   it also surface "the line range you're trying to edit was just
   modified by a previous edit; re-read the file"? Read-before-edit
   tracks reads, not "edits since last read." A "stale-since-edit"
   variant could detect when the model is fighting its own diff.

2. **Tighter governor for repeat-edit loops.** Current threshold is
   6 edits-per-file before stop. Could drop to 4 — the failure mode
   on attempt 5-6 is rarely "okay this is the one that converges,"
   it's just running out the cap. Low-risk change.

3. **Surface the crash class in the admin telemetry.** The
   build-success dashboard tracks outcomes; the operator should be
   able to see "X% of crashes are file-edit loops" at a glance.

None of these are blocking. The headline is **the governor handled
it**. The crash is N=1 on the new corrected vanilla prompt, on the
free-tier model that does most production traffic. If we see the
same model crash >10% on this prompt at higher N, that's a
different conversation.

## Conclusion

Documented for completeness. No action needed in production. **Cell
counts: 9/10 → reflect this as a known failure mode of the corrected
vanilla prompt on Qwen35B specifically; comparable cells on the
other two models in the sweep didn't crash.**
