---
name: subagent-driven-development
description: Use when executing a multi-task implementation plan. Dispatches a fresh Agent per task with a two-stage review (spec compliance, then code quality).
version: 2.0.0
license: MIT
metadata:
  tags: [delegation, subagent, implementation, workflow]
  related_skills: [writing-plans, requesting-code-review, test-driven-development, systematic-debugging]
---

# Subagent-Driven Development

## Overview

Execute a plan by dispatching a fresh Claude Code subagent (`Agent` tool) per task, then reviewing each task in two stages before moving on.

**Core principle:** Fresh context per task + independent review = high signal, fewer compounding mistakes.

## When to use

- You have an implementation plan (ideally from `writing-plans`).
- Tasks are mostly independent (don't touch the same files simultaneously).
- You want automated quality gates between tasks.

If the whole job is one small edit, just do it — subagent overhead isn't worth it.

## Process

### 1. Parse the plan once

Read the plan with `Read`. Extract every task with its full text. Create a tracked task list with `TaskCreate`.

Never ask a subagent to read the plan — pass the task content directly in the prompt.

### 2. Per task workflow

For each task, run three subagent calls in sequence:

#### 2a. Implementer

```
Agent(
  subagent_type="general-purpose",
  description="Implement <task name>",
  prompt="""
TASK: <full task text from plan>

FILES:
- Create: <paths>
- Modify: <paths>
- Test:   <paths>

REQUIREMENTS:
- Follow test-driven-development: write failing test, run it, implement, run it, run full suite.
- Test command: cd web && npm run test
- Lint:         cd web && npm run lint
- Typecheck:    cd web && npx tsc --noEmit (when TypeScript surface changed)

COMMIT: one commit at the end with message:
  <type>(<scope>): <imperative summary>
Body (if any) explains WHY in ≤5 lines. No Co-Authored-By trailers. ≤600 lines changed (excluding lockfiles/migrations). Follow .settings/standards/commits.md.

PROJECT CONTEXT:
<relevant files, conventions, constraints>
"""
)
```

Run implementers sequentially when tasks share files. Run in parallel (one message, multiple `Agent` calls) when tasks are fully independent.

#### 2b. Spec compliance reviewer

```
Agent(
  subagent_type="general-purpose",
  description="Spec review",
  prompt="""
Independently verify the implementation matches the task spec. You have no prior context.

ORIGINAL TASK SPEC:
<exact task text from the plan>

FILES TO REVIEW:
<paths>

Check:
- All spec requirements present?
- File paths match?
- Signatures/behavior match?
- Nothing out of scope was added?

Report: PASS, or a concrete list of gaps. Do not fix anything — report only.
"""
)
```

If gaps: dispatch a fix subagent targeting only those gaps, then re-run the spec reviewer. Do not move on until PASS.

#### 2c. Code quality reviewer

Only after spec PASSes:

```
Agent(
  subagent_type="general-purpose",
  description="Quality review",
  prompt="""
Independent code review. You have no prior context.

FILES:
<paths>

Check:
- Follows project conventions (TypeScript strictness, existing patterns in neighboring files).
- Error handling at real boundaries only (project CLAUDE.md: no speculative validation).
- Tests cover the behavior, not the mock.
- No security issues (injection, unsafe eval, leaked secrets, path traversal).
- No commented-out code, debug logs, or dead branches.
- No aspirational docs or fabricated content (per project CLAUDE.md).

Output:
- Critical: [must fix]
- Important: [should fix]
- Minor: [optional]
- Verdict: APPROVED | REQUEST_CHANGES
"""
)
```

Fix critical/important, re-review. Minor is optional.

Consider also invoking the `requesting-code-review` skill after the quality reviewer — it runs static scans and a fail-closed reviewer aligned with project security gates.

#### 2d. Mark complete

`TaskUpdate` the task to `completed`. Move on.

### 3. Final integration review

After all tasks are complete:

```
Agent(
  subagent_type="general-purpose",
  description="Integration review",
  prompt="All plan tasks are complete. Review the full change set for integration issues, regressions, and cross-task inconsistencies. Run: cd web && npm run test && npm run lint."
)
```

Resolve anything critical before handing back to the user.

## Rules

1. **Fresh `Agent` per task.** No reusing a subagent across tasks — context pollution is the whole failure mode this skill exists to prevent.
2. **Two reviews, in order: spec first, quality second.** Quality review before spec PASS is wasted work.
3. **Fix subagent ≠ implementer ≠ reviewer.** Three contexts, never collapsed.
4. **Sequential on shared files, parallel only when fully independent.** If two tasks touch the same module, serialize.
5. **Provide task text in the prompt.** Never make a subagent open the plan file.
6. **Answer subagent questions before letting it proceed.** Don't rush past ambiguity.
7. **Commit per task.** Each implementer ends with one commit matching `.settings/standards/commits.md`. No `Co-Authored-By`.
8. **Controller does not hand-patch.** If a review fails, dispatch a scoped fix subagent — do not edit in the controller session.
9. **Track progress with `TaskCreate`/`TaskUpdate`.** One task per plan item; mark complete only after both reviews PASS.

## Anti-patterns — stop immediately

- **Reusing a subagent across tasks** to "save tokens". Defeats the isolation.
- **Skipping the spec reviewer** because the implementer "said it was done".
- **Running quality review first** because spec looks obvious.
- **Dispatching parallel implementers on overlapping files.** Last write wins and one task's work disappears.
- **Controller fixes review findings directly.** Pollutes the controller with implementation detail.
- **Merging "minor" issues forward without recording them.** They compound. Either fix or file a follow-up task explicitly.
- **Accepting "close enough" on spec compliance.** If it deviates, either update the plan (with user approval) or fix the code.
- **Long-lived side branches.** Commit directly to the current branch — a local auto-hook otherwise splits work across `feat/*` branches (per project feedback).
- **Adding `Co-Authored-By` trailers.** Forbidden by project `CLAUDE.md`.
- **Batching multiple plan tasks into one commit.** Each task is its own commit; if they must ship together, that's a plan design error, not a commit-time workaround.
- **Letting the integration reviewer run before all per-task reviews passed.** Integration review assumes the parts are individually sound.

## Red flags — never do these

- Start implementation without a plan.
- Skip either review stage.
- Run code-quality review before spec compliance passes.
- Dispatch parallel implementers for tasks that touch the same files.
- Make the subagent read the plan file (provide task text in the prompt).
- Let the implementer self-review in place of a fresh reviewer.
- Hand-patch fixes in the controller session when a review fails — dispatch a fresh fix subagent instead (prevents context pollution).
- Accept "close enough" on spec compliance.
- Add `Co-Authored-By` trailers to commits (forbidden by project CLAUDE.md).

## Integration with other skills

- **`writing-plans`** produces the plan this skill executes.
- **`test-driven-development`** — include the cycle in every implementer prompt.
- **`requesting-code-review`** — use for the security/static-scan pass on large tasks.
- **`systematic-debugging`** — if an implementer hits a bug it can't explain, hand off to this skill before continuing.

## Why

- Fresh context per task → no confusion from prior state.
- Independent review → catches what the implementer missed.
- Two stages → "did you build the right thing?" and "did you build it well?" are different questions and need separate answers.
