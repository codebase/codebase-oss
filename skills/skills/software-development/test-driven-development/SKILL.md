---
name: test-driven-development
description: Use before writing implementation code for any feature or bugfix. Enforces the RED-GREEN-REFACTOR cycle across the full test pyramid — vitest units at the bottom, Cypress E2E at the top — using this project's tooling.
version: 2.1.0
license: MIT
metadata:
  tags: [testing, tdd, e2e, cypress, quality]
  related_skills: [systematic-debugging, writing-plans, subagent-driven-development, requesting-code-review]
---

# Test-Driven Development

## Overview

Write the test first. Watch it fail. Write minimal code to pass.

**Core principle:** If you didn't watch the test fail, you don't know if it tests the right thing.

## When to use

**Always:** new features, bug fixes, behavior-changing refactors.

**Exceptions (ask first):** throwaway prototypes, generated code, pure config.

"Skip TDD just this once" is rationalization. Stop.

## The iron law

```
NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST
```

If you wrote code before the test, delete it and restart. Don't keep it as "reference" — you will adapt it.

## Red-Green-Refactor

### RED — Write a failing test

One minimal test, one behavior, clear name.

```ts
// web/backend/auth/hash.test.ts
import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "./hash";

describe("hashPassword", () => {
  it("verifies a password against its own hash", async () => {
    const hash = await hashPassword("hunter2");
    expect(await verifyPassword("hunter2", hash)).toBe(true);
  });
});
```

Rules:
- One behavior per test.
- Name describes behavior, not implementation. "and" in the name → split.
- Real code where possible. Mocks only when you must (network, clock, crypto randomness).

### Verify RED — watch it fail

**Mandatory.** Never skip.

```bash
cd web && npm run test -- backend/auth/hash.test.ts
```

Confirm:
- The test fails (not a syntax/import error).
- The failure message is what you expected.
- It fails because the feature is missing, not a typo.

If it passes immediately, you're testing something that already works — fix the test.

### GREEN — Minimal code

Write the least code that makes the test pass.

```ts
// web/backend/auth/hash.ts
import { hash, verify } from "argon2";

export const hashPassword = (pw: string) => hash(pw);
export const verifyPassword = (pw: string, h: string) => verify(h, pw);
```

Don't add features, logging, or "improvements" beyond the test. Cheating (hard-coded returns, duplication) is acceptable here — REFACTOR fixes it.

### Verify GREEN — watch it pass

```bash
cd web && npm run test -- backend/auth/hash.test.ts   # new test passes
cd web && npm run test                                # full suite, no regressions
```

Output must be pristine — no warnings bleeding through.

If the new test fails: fix the code, not the test. If other tests fail: you introduced a regression — fix it now, not later.

### REFACTOR — Clean up

After GREEN only:
- Remove duplication.
- Improve names.
- Extract helpers.

Tests stay green throughout. If they go red during refactor, undo immediately and take smaller steps. No behavior changes — that's the next RED.

### Repeat

Next failing test for the next behavior.

## Why order matters

- **"Tests after verify the same thing."** No. Tests after pass immediately, which proves nothing — they might test the wrong behavior, or miss edge cases you forgot. Tests first prove the test actually catches the bug.
- **"I manually tested it."** Ad-hoc testing is unrepeatable. It breaks silently on future changes.
- **"Deleting work is wasteful."** Sunk cost. Unverified code is technical debt — keeping it is the waste.

## Common rationalizations

| Excuse | Reality |
| --- | --- |
| Too simple to test | Simple code still breaks. 30 seconds. |
| Already manually tested | Not systematic, no record, can't rerun. |
| Keep as reference, write tests first | You will adapt it. That's tests-after. Delete. |
| Hard to test = dogma | Hard to test = bad design. Listen to the test. |
| Existing code has no tests | Add tests for the code you touch. |

## Rules

1. **Test first, always.** No production code without a failing test that precedes it.
2. **Watch the test fail.** A test that passes on first run proves nothing — rewrite it.
3. **Minimal GREEN.** Write the least code that passes. No bonus features, no logging "while we're here".
4. **Refactor only on green.** Behavior changes belong in the next RED, not in REFACTOR.
5. **Test behavior, not implementation.** Refactoring should not break correct tests.
6. **Lowest layer that can prove it.** Unit > integration > E2E. Pick the cheapest that catches the failure mode.
7. **Full suite before commit.** `cd web && npm run test` (+ `npm run cypress:run` if E2E changed), `npm run lint`, and `npx tsc --noEmit` when TypeScript surface changed. Clean or fix.
8. **Bug fix = failing test first.** See `systematic-debugging` — the regression test is the proof.
9. **No `.skip` / `.only` in committed code.** Either fix the test or delete it with a commit explaining why.
10. **No mocking the system under test.** Mocks are for external boundaries only.

## Red flags — stop and restart

- Code before test
- Tests added "later"
- Test passed on first run
- Can't explain why it failed
- "Just this once"

Any of these → delete and restart with TDD.

## Project specifics

- **Unit/integration runner:** vitest (`cd web && npm run test`, `cd web && npm run test:backend`, or the package-specific script).
- **E2E runner:** Cypress 13 (`cd web && npm run cypress:run` for headless, `cd web && npm run cypress:open` for interactive). Specs live in `web/cypress/e2e/`, fixtures in `web/cypress/fixtures/`, commands in `web/cypress/support/`. `cypress-axe` is available for a11y assertions.
- **Lint/typecheck** before commit: `cd web && npm run lint`, plus `cd web && npx tsc --noEmit` when TypeScript surface changed.
- **Commit after GREEN + REFACTOR** using Conventional Commits per `.settings/standards/commits.md`:
  - `test(<scope>): …` when adding tests alone (units or E2E)
  - `feat(<scope>): …` / `fix(<scope>): …` for behavior
  - Body 1-5 lines explaining WHY. No `Co-Authored-By`. ≤600 lines per commit.

## Test pyramid

TDD at every layer — the cycle is the same, only the runner changes.

| Layer | Runner | When to add | Cost |
| --- | --- | --- | --- |
| Unit | vitest | Pure logic, a single function or module. Default choice. | Cheapest, fastest. |
| Integration | vitest | Module boundaries — a route handler + its dependencies, a Convex function against a test db. | Medium. |
| E2E | Cypress | A real user-visible journey through the browser. One per critical path. | Slow; keep few and high-value. |

**Rule of thumb:** push every test as far down the pyramid as it can go while still proving the behavior. E2E is not a substitute for a unit test — it is the proof that the wired-together system does the thing.

### When to write an E2E test (not just units)

Write a Cypress spec when, and only when:

- The behavior is a **user-visible journey** that crosses the network boundary (UI → API → db → UI).
- A unit test cannot catch the failure mode (e.g., a bad CSP header, a real auth redirect, a Convex mutation shape mismatch, a11y regression).
- It is on a **critical path** — login, checkout, the primary happy path of a feature. Edge cases belong in units.

Do **not** write a Cypress test for logic you can test in vitest. "Because E2E feels more real" is the bad reason. Flake, slowness, and maintenance cost make over-E2E'ing a net negative.

## E2E cycle with Cypress

Same RED-GREEN-REFACTOR, spec-first.

### RED — write the failing spec

```ts
// web/cypress/e2e/auth/login.cy.ts
describe("login", () => {
  it("lets a known user reach the dashboard", () => {
    cy.intercept("POST", "/api/auth/login").as("login");
    cy.visit("/login");
    cy.findByLabelText(/email/i).type("user@example.com");
    cy.findByLabelText(/password/i).type("hunter2");
    cy.findByRole("button", { name: /sign in/i }).click();
    cy.wait("@login").its("response.statusCode").should("eq", 200);
    cy.location("pathname").should("eq", "/dashboard");
    cy.findByRole("heading", { name: /welcome/i }).should("be.visible");
  });
});
```

Rules specific to E2E:

- **One journey per spec.** "and" in the `it` name → split.
- **Assert against user-visible output** (`findByRole`, `findByLabelText`, visible text). Never assert against component internals or test ids unless nothing else identifies the element.
- **Seed state deterministically** — fixture in `web/cypress/fixtures/`, a `cy.task` that resets the db, or a purpose-built `/test/seed` route behind a dev-only flag. Never rely on a shared dev environment.
- **Intercept the network you care about** (`cy.intercept` + aliased `cy.wait`). Don't arbitrarily `cy.wait(ms)`.
- **Stub only the third-party boundary** (Stripe, OAuth provider, external APIs). Everything inside the app runs for real — that's the point of E2E.

### Verify RED

Start the app, run only the new spec:

```bash
cd web && npm run dev        # separate terminal
cd web && npm run cypress:run -- --spec "cypress/e2e/auth/login.cy.ts"
```

Confirm the expected failure (e.g. "Timed out retrying: expected `/dashboard`"). If it fails for the wrong reason — selector typo, missing seed, dev server down — fix the test, not the app, and re-run.

### GREEN — minimal implementation

Wire the route, form, and handler. Nothing more. The spec is the bar.

### Verify GREEN

```bash
cd web && npm run cypress:run -- --spec "cypress/e2e/auth/login.cy.ts" # target spec
cd web && npm run cypress:run                                          # full E2E suite
cd web && npm run test                                                 # units still pass
```

Output must be clean. Flake counts as a failure — fix the selector, the wait, or the seed; don't retry.

### REFACTOR

- Extract repeated flows into `web/cypress/support/commands.ts` (`cy.loginAs(user)`).
- Move inline data into fixtures when reused.
- Consolidate selectors by using semantic queries.

Tests stay green. No new behavior.

## E2E anti-patterns — stop immediately

- `cy.wait(2000)` instead of waiting on a network/UI condition.
- Selectors coupled to CSS class names or DOM structure (`.btn.btn-primary > span:nth-child(2)`).
- Tests that depend on prior test order or shared mutable state.
- Screenshots diffed pixel-for-pixel as the primary assertion.
- Mocking the app's own API (that's a vitest integration test).
- One mega-spec that walks through the whole app.
- Skipping tests with `.skip` to land a PR ("we'll fix it later"). Either fix it or delete it with a commit explaining why.
- Disabling retries project-wide to hide flake. Fix the flake.

## Accessibility checks

`cypress-axe` is installed. Add an a11y assertion to each critical-path spec:

```ts
import "cypress-axe";

it("dashboard has no detectable a11y violations", () => {
  cy.visit("/dashboard");
  cy.injectAxe();
  cy.checkA11y(null, { includedImpacts: ["critical", "serious"] });
});
```

A violation is a failing test, not a warning.

## Verification checklist

Before marking work complete:

- [ ] Every new function has a unit test.
- [ ] Every new user-visible journey on a critical path has a Cypress spec.
- [ ] You watched each test (unit and E2E) fail before implementing.
- [ ] Each failure was for the expected reason.
- [ ] You wrote the minimum code to pass.
- [ ] `cd web && npm run test` passes, output pristine.
- [ ] `cd web && npm run cypress:run` passes, no flake, no `.skip`.
- [ ] Lint and typecheck clean.
- [ ] Edge cases and errors covered — at the lowest layer that can prove them.

Missed any box? You skipped TDD. Start that test over.

## When stuck

| Problem | Solution |
| --- | --- |
| Don't know how to test | Write the wished-for API. Write the assertion first. |
| Test too complicated | Design too complicated. Simplify the interface. |
| Must mock everything | Code too coupled — use dependency injection. |
| Setup huge | Extract helpers; if still huge, redesign. |

## Integration with `systematic-debugging`

Found a bug? Write a failing test that reproduces it before fixing. The test proves the fix landed and prevents regression.

Never fix a bug without a test.

## Final rule

```
Production code → a test for it existed and failed first
Otherwise → not TDD
```

No exceptions without the user's explicit permission.
