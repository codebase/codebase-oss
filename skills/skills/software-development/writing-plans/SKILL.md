---
name: writing-plans
description: Use when you have a multi-step task that needs a concrete implementation plan. Produces bite-sized tasks with exact paths, code examples, verification commands, and commit boundaries aligned with this project's standards.
version: 2.0.0
license: MIT
metadata:
  tags: [planning, design, implementation, workflow]
  related_skills: [plan, subagent-driven-development, test-driven-development, requesting-code-review]
---

# Writing Implementation Plans

## Overview

Write plans assuming the implementer has no prior context for this task. Document what they need: which files to touch, what to write, how to verify, where the commit boundaries are.

**Core principle:** A good plan makes implementation obvious. If someone has to guess, the plan is incomplete.

## When to use

- Multi-step features or refactors
- Work you intend to hand off to a subagent (see `subagent-driven-development`)
- Any change large enough to span multiple commits

Skip for trivial one-file edits — just do them.

## Task granularity

Each task should be ~2-5 minutes of focused work and map to **one commit**. The project requires single-logical-change commits capped at 600 lines (excluding lockfiles and migrations) — if a task would blow past that, split it.

**Too big:** "Build authentication system."

**Right size:**
- "Add User type with email field"
- "Add password hashing helper"
- "Wire login route to hashing helper"

## Plan structure

```markdown
# <Feature> Implementation Plan

**Goal:** One sentence.

**Approach:** 2-3 sentences about the architecture.

**Tech:** Key libraries/frameworks already in use.

---

### Task N: <Descriptive name>

**Objective:** One sentence.

**Files:**
- Create: `exact/path/to/new.ts`
- Modify: `exact/path/to/existing.ts` (near line N)
- Test:   `exact/path/to/existing.test.ts`

**Steps:**
1. Write failing test (see `test-driven-development`).
2. Run: `cd web && npm run test -- path/to/test` — expect FAIL.
3. Implement minimal code.
4. Run the test again — expect PASS.
5. Run full suite for regressions: `cd web && npm run test`.
6. Commit (see Commit section).

**Commit:** `<type>(<scope>): <imperative summary>` per `.settings/standards/commits.md`.
```

## Writing process

### 1. Understand requirements

Read the request, related files, and any linked issues. Resolve ambiguity before writing the plan, not during.

### 2. Explore the codebase

Use `Grep`, `Glob`, `Read`. For broad surveys, delegate:

```
Agent(subagent_type="Explore", description="Map X", prompt="...")
```

Map:
- Where similar features live.
- What conventions this area follows.
- What tests already exist that you might break.

### 3. Design the approach

Decide file layout, dependencies, test strategy. Prefer the smallest change that works. No speculative abstractions (project CLAUDE.md: no features beyond what the task requires).

### 4. Write tasks in order

1. Setup / infrastructure
2. Core behavior (TDD per task)
3. Edge cases
4. Integration / wiring
5. Cleanup

### 5. Fill in details

For each task:
- **Exact file paths** (not "the config file").
- **Complete code snippets** where useful — not prose describing them.
- **Exact verification commands** with expected result.
- **Commit message** matching project conventions.

### 6. Review before handing off

Checklist:
- [ ] Each task ≤ one commit ≤ 600 lines of change.
- [ ] Each task is independently verifiable.
- [ ] File paths and commands are exact.
- [ ] No aspirational docs (no policy/spec files for systems that don't exist yet).
- [ ] Commit messages follow `.settings/standards/commits.md` (conventional commits, WHY in body, 1-5 line bodies, no `Co-Authored-By`).
- [ ] TDD, DRY, YAGNI applied.

## Commits in plans

Project rules (from `CLAUDE.md` and `.settings/standards/commits.md`):
- Conventional Commits format: `<type>(<scope>): <summary>`.
- Subject ≤72 chars, imperative.
- Body (if present) 1-5 lines, explains WHY — never lists files or line counts.
- One logical change per commit; if the subject needs "and", split it.
- **No `Co-Authored-By` trailers.**
- ≤600 lines changed per commit, excluding lockfiles and migrations.

Every task in a plan should end with the exact commit message to use.

## Common mistakes

| Bad | Good |
| --- | --- |
| "Add auth" | "Add `hashPassword` helper in `web/backend/auth/hash.ts`" |
| "Test it works" | "Run `cd web && npm run test -- auth/hash` — expect PASS" |
| "Create the model" | "Create `web/backend/models/user.ts` with `User` type" |
| "Add validation" | Full code snippet for the validation function |

## Rules

1. **One task = one commit.** If a task can't commit cleanly under the project's 600-line cap with a single conventional-commit subject, split it.
2. **Exact paths, exact commands, exact expected output.** If the implementer has to guess, the plan is incomplete.
3. **TDD is mandatory, not optional.** Every behavior-producing task includes a failing test step before the implementation step.
4. **Tests at the lowest layer that can prove the behavior.** Units in vitest by default; Cypress E2E only for user-visible journeys on critical paths.
5. **State assumptions explicitly.** Auth model, tenancy, env vars, data shape, feature flags — call them out so the user can correct them before work starts.
6. **Cite existing code.** When you introduce a pattern, point at the file that already uses it. If no such file exists, flag that you're introducing a new pattern.
7. **Commit message shipped with the task.** Include the exact `<type>(<scope>): <summary>` line. Body 1-5 lines WHY, no `Co-Authored-By`.
8. **No aspirational docs.** Do not plan spec/governance/policy files for systems that do not yet exist.

## Anti-patterns — reject the plan if you see these

- **Vague tasks.** "Add auth", "Wire it up", "Handle errors". Replace with concrete function/file/behavior.
- **Prose instead of code.** "Add a validator" with no code — write the function the implementer will paste.
- **"It should work" verification.** Replace with an exact command and the exact expected result.
- **Implicit ordering.** If Task 5 silently depends on Task 2's helper, say so in Task 5's context block.
- **Speculative generality.** Flags, config knobs, or abstraction layers "for later" — remove them (project YAGNI rule).
- **Unscoped scope creep.** "While we're here, let's also…" belongs in a separate plan, not this one.
- **Phase 2 / future work dumping ground.** Either in scope (with details) or out of scope (with a one-line explicit defer).
- **Cross-cutting refactors bundled with features.** The refactor gets its own plan and its own commits.
- **Tests bolted on at the end.** "Task N: add tests for everything" is not TDD. Each task pairs its test with its code.
- **Migrations, lockfiles, and generated files counted in the 600-line cap.** They are excluded — say so explicitly when relevant so the implementer doesn't split unnecessarily.
- **`git push` or PR creation baked into a task.** Those are controller-level actions that require user confirmation; never pre-authorize them in a plan.

## Handoff

Once the plan is written, ask the user:

> "Plan ready. Execute now, or hand off to `subagent-driven-development` (fresh subagent per task with spec + quality review)?"

Proceed only after the user confirms.
