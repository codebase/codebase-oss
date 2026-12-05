---
name: systematic-debugging
description: Use when a bug, test failure, or unexpected behavior needs diagnosis. Enforces a root-cause-first process — reproduce, isolate, hypothesize, verify, fix, regression-test — instead of guess-and-patch.
version: 1.0.0
license: MIT
metadata:
  tags: [debugging, diagnosis, quality, root-cause]
  related_skills: [test-driven-development, requesting-code-review, writing-plans]
---

# Systematic Debugging

## Overview

Find the root cause before changing code. Every fix ships with a test that would have caught the bug.

**Core principle:** A fix without a reproducer is a guess. A fix without a regression test is temporary.

## When to use

- A test is failing and you don't know why.
- A user reports behavior that disagrees with intent.
- Something worked yesterday and doesn't today.
- You're tempted to "just try adding an if".

## The loop

### 1. Reproduce

Produce the smallest, most deterministic reproduction you can.

- Exact command, exact input, exact environment.
- If it's flaky, characterize the flake (how often, any pattern) before fixing anything.
- If you can't reproduce, stop. Gather more data — logs, stack traces, user session, database state. Do not patch blind.

Write the reproduction down. Paste the command and its output in your notes or the PR body.

### 2. Isolate

Shrink the surface area.

- Binary-search the history with `git bisect` when a recent change likely introduced it.
- Shrink inputs (smaller payload, fewer steps) until each removal changes the outcome.
- Shrink code path: add `console.log`/`print` at each suspected decision point, or run in the debugger. Remove them before commit.
- Separate "where it goes wrong" from "where the wrong behavior is visible" — they're often different.

Use `Grep` and `Read` to follow the data flow from input to the visible failure, not the other way around.

### 3. Hypothesize

State, in one sentence, what you think the root cause is. Write it down.

A good hypothesis:
- Names specific code or state that is wrong.
- Predicts something you haven't yet observed.
- Is falsifiable — you can design a check that would disprove it.

"Something weird with the cache" is not a hypothesis. "The cache key omits the tenant id, so tenant B reads tenant A's result" is.

### 4. Verify the hypothesis

Before changing production code:

- Write a **failing test** that expresses the hypothesis. If the hypothesis is right, the test fails in exactly the way you predicted.
- Or add a temporary assertion/log that would confirm or refute the hypothesis at runtime.

If the test fails for a different reason than predicted, the hypothesis is wrong. Go back to step 2 with new information.

This is the step most often skipped. Don't.

### 5. Fix the root cause

Change the smallest thing that makes the failing test pass. Do not:

- Patch the symptom further downstream.
- Add a conditional that papers over the wrong state.
- Catch-and-swallow errors to make the test pass.
- Refactor unrelated code in the same commit (project CLAUDE.md: bug fixes don't need surrounding cleanup).

If the fix feels like it belongs somewhere else in the stack, re-check the hypothesis — you may have the wrong root cause.

### 6. Verify the fix

Run the full suite, not just the new test:

```bash
cd web && npm run test
cd web && npm run lint
cd web && npx tsc --noEmit   # when TypeScript surface changed
```

No new failures, no new warnings.

### 7. Keep the regression test

The failing test from step 4 is now a passing test. It stays. It is the artifact that proves the bug existed and proves it does not return. Commit it with the fix.

## Rules

1. **No fix without a reproduction.** If you can't reproduce, gather data — don't patch blind.
2. **No fix without a hypothesis.** State the root cause in one falsifiable sentence before changing code.
3. **No fix without a failing test.** The test that would have caught the bug lands with the fix.
4. **Fix the root cause, not the symptom.** Downstream patches hide the real defect.
5. **One logical change per commit.** The fix + its regression test; nothing else (project CLAUDE.md: no opportunistic cleanup in a bug fix).
6. **Remove instrumentation before commit.** Debug logs, `console.log`, ad-hoc assertions are for the loop, not the repo.
7. **Keep the regression test forever.** It is the artifact that proves the bug existed and guards its return.
8. **Escalate, don't guess.** After two failed hypotheses, stop and gather more data or ask the user.

## Anti-patterns — stop immediately

- **Patch-and-pray.** Changing code until the test passes without understanding why.
- **Symptom fixing.** Wrapping the failure site in a try/catch instead of fixing the bad state upstream.
- **"Probably a race condition."** Not an explanation. Prove it — add ordering checks, inject delays, capture a trace.
- **"It works on my machine."** Difference between environments IS the bug. Characterize it.
- **Multiple changes in one commit.** You won't know which one fixed it. Bisect into single changes.
- **Disabling the test.** If the test is wrong, fix the test — with a commit explaining why. If the code is wrong, fix the code. Never just skip.
- **Fix without a regression test.** The bug will return. Every time.

## When stuck

| Symptom | Move |
| --- | --- |
| Can't reproduce | Collect more data: logs, env, timing, user input. Don't guess. |
| Reproduced but unclear path | `git bisect` between last-known-good and now. |
| Stack trace points to framework code | Read the frames above it — the cause is in your code, the symptom surfaces in theirs. |
| Heisenbug (disappears when observed) | Instrumentation is changing timing. Add persistent logging and remove it. |
| Test passes in isolation, fails in suite | Order dependency or shared state. Run the failing test with a few neighbors until you find the pair. |
| Works locally, fails in CI | Difference is the cause: env vars, node version, file system case, locale, clock, network. Enumerate. |

## Delegating to a subagent

For a bug that requires broad codebase exploration (tracing a data flow across many files), delegate the investigation:

```
Agent(
  subagent_type="Explore",
  description="Trace <symptom> to root cause",
  prompt="""
Reproduction: <exact command/input/output>
Observed failure: <what goes wrong>
Expected: <what should happen>
Suspected area: <files or modules>

Trace the data flow from input to the failure site. Report:
- The call path
- The first function where state is wrong (not just the site that surfaces it)
- One or two candidate root-cause hypotheses with evidence
Do not fix anything. Report only.
"""
)
```

Use the report to form the hypothesis — don't let the subagent jump to a fix without step 4.

## Commit

One commit: the fix + the regression test. Follow `.settings/standards/commits.md`:

```
fix(<scope>): <imperative summary of the bug, not the fix>

<1-5 lines explaining WHY the bug happened — the invariant that was
violated, not the line that changed. No list of files.>
```

No `Co-Authored-By`. ≤600 lines changed. One logical change.

## Integration

- **`test-driven-development`** — step 4 (failing test for the hypothesis) is a RED. Step 5 is the minimal GREEN. Same discipline.
- **`requesting-code-review`** — run the pre-commit pipeline before shipping the fix; the independent reviewer catches scope creep and missed edge cases.
- **`writing-plans`** — if the bug requires a multi-step fix, stop and write a plan first.
