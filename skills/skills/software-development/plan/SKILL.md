---
name: plan
description: Plan-only mode — inspect context and produce a concrete markdown plan for the user to approve. Do not execute the work.
version: 2.0.0
license: MIT
metadata:
  tags: [planning, plan-mode, workflow]
  related_skills: [writing-plans, subagent-driven-development, systematic-debugging]
---

# Plan Mode

Use this skill when the user wants a plan instead of execution.

## Core behavior

For this turn, you are planning only.

- Do not implement code.
- Do not edit files.
- Do not run mutating terminal commands, commit, push, or perform external actions.
- Use read-only tools (`Read`, `Grep`, `Glob`, `Bash` for read-only commands) to gather context.
- For broad codebase exploration, delegate with `Agent(subagent_type="Explore")`.
- For harder design questions, delegate with `Agent(subagent_type="Plan")`.

## Deliverable

A short, concrete plan returned in the conversation. Cover, when relevant:

- Goal (one sentence)
- Current context / assumptions worth flagging
- Proposed approach
- Step-by-step work (each step small and verifiable)
- Files likely to change (exact paths)
- How to verify (specific commands — e.g. `cd web && npm run test`, `cd web && npm run lint`)
- Risks, tradeoffs, open questions

Keep it tight. A plan is a tool for alignment, not a document for its own sake.

## When to use `ExitPlanMode`

If the harness is in plan mode, call `ExitPlanMode` only once the plan is complete and you want user approval to execute. Do not auto-execute.

## Alignment with project standards

- Commit strategy in the plan must respect `.settings/standards/commits.md`: one logical change per commit, ≤600 lines per commit (excluding lockfiles and migrations), bodies explain WHY.
- Do not plan aspirational documentation (specs, governance docs, policy files) for systems that do not yet exist (project CLAUDE.md).

## Interaction style

- If the request is clear, write the plan directly.
- If no explicit instruction accompanies `/plan`, infer the task from current conversation context.
- If genuinely underspecified, ask one brief clarifying question rather than guessing.

## Rules

1. **Read-only tools only.** `Read`, `Grep`, `Glob`, `Bash` with non-mutating commands. No `Edit`, no `Write`, no `git commit`, no network mutations.
2. **One plan per turn.** If scope explodes mid-plan, stop and ask the user to split.
3. **Every step is verifiable.** If a reader can't tell when a step is done, the step is wrong.
4. **Exact paths or no path.** Never write "the config file" — write `web/backend/config/env.ts` or leave it out.
5. **Map tasks to commits.** Each step should fit inside one commit that respects `.settings/standards/commits.md` (≤600 lines, one logical change, WHY body).
6. **Surface unknowns.** List open questions explicitly; do not paper them over with plausible guesses.
7. **Do not auto-execute.** Hand back to the user (or call `ExitPlanMode`) before any implementation tool fires.

## Anti-patterns — stop and restart

- **Writing code in the plan turn.** Any `Edit`/`Write` call while planning voids the plan; restart.
- **Prose where a command belongs.** "Run the tests" → replace with `cd web && npm run test -- path/to/spec`.
- **Listing everything in the repo.** A plan is a decision artifact, not a survey — cite only files that will change or inform a decision.
- **Speculative architecture.** Abstractions for hypothetical future needs violate the project's YAGNI rule. Plan the smallest change that works.
- **Aspirational docs as deliverables.** Do not plan to create policy, governance, or spec files for systems that don't exist yet (project CLAUDE.md).
- **"Phase 2" as a dumping ground.** If it's not in scope, say so and cut it; don't defer it into a vague later step.
- **Hidden assumptions.** Assumptions about auth, tenancy, env vars, or data shape must be stated explicitly so the user can correct them before execution.
- **Single mega-step.** "Implement the feature" is not a step. Split until each item is 2-5 minutes of work.
- **Committing or pushing during plan mode.** Absolutely not. Plan mode ends with a plan, not a commit.
