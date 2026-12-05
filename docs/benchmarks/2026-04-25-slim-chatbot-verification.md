# Slim chatbot scaffold — N=20 verification

Completes the arc that started in `2026-04-25-deep-dive-from-100-traces.md`.
The deep dive said chatbot's 15% completion was a scaffold problem, not a
model problem; the verification round on the old scaffold confirmed that
even with the validator + Turbo + dependency fixes, the underlying scaffold
was structurally broken (conflicting package managers, missing pnpm,
build-time env crashes). This sweep verifies the replacement.

## TL;DR

**20 of 20 (100%). Mean 57 ± 16s. 3.9 ± 0.7 tool calls.** Tight stdev,
no failures, no anomalies. The slim scaffold is the new top performer
on Codebase Auto by every metric.

## Sweep config

| param | value |
|-------|-------|
| sweep label | `slim-chatbot-2026-04-25T12-17-16` |
| git SHA | `283c979` |
| model | `minimax-m2.7` (Codebase Auto) |
| scaffold | `scaffold-chatbot` (slim, replaced shadcn-chatbot-kit) |
| runs | 20 |
| trace mode | full-trace (system prompt + conversation + git diff per run) |

## Before / after

| metric | old (heavyweight) | **new (slim)** | improvement |
|--------|-------------------|----------------|-------------|
| completion rate | 3/20 (15%)        | **20/20 (100%)** | +85 pts |
| mean elapsed    | 411 ± 147s        | **57 ± 16s**     | **7.2× faster** |
| mean tools      | 38.5 ± 7.5        | **3.9 ± 0.7**    | 9.9× fewer |
| mean shell      | 11.6 ± 5.2        | **0.6 ± 0.5**    | ~20× fewer |
| p10-p90 elapsed | 235-631s          | **40-79s**       | tighter band |

## Why the old scaffold failed (and the slim one didn't)

The old `scaffold-chatbot` was a fork of `shadcn-chatbot-kit` — a
Turborepo monorepo with pnpm, contentlayer, a 50-component shadcn UI
registry, and an `apps/www/` chat application five levels deep.

When we ran N=20 with all four deep-dive fixes applied (validator
nextjs branch, Turbo guidance, anti-thrashing rule, working git-diff),
completion dropped to **0/20**. The fixes uncovered three structural
bugs:

1. **Conflicting package managers.** Both `package-lock.json` (npm) and
   `pnpm-workspace.yaml` (pnpm) shipped. Turbo couldn't decide.
2. **pnpm not installed on the build host.** `packageManager: pnpm@9.5.0`
   plus `pnpm --filter=www ...` scripts meant the scaffold required pnpm,
   which wasn't on our build VM.
3. **Build-time crash on missing env var.** `apps/www/app/api/transcribe/route.ts`
   threw `Missing GROQ_API_KEY` at module-eval time, which Next runs
   during `next build` for "collect page data."

The slim scaffold avoids all three by being a **single Next.js app**:

- Single `package.json`, npm only, no pnpm.
- 13 source files vs the old 1000+.
- All env-var checks live inside the request handler in
  `app/api/chat/route.ts`, never at module scope.
- The streaming protocol is `useChat` + `streamText` straight from the
  Vercel AI SDK — we don't reimplement it.

## What's in the new scaffold

```
package.json                  # npm, ai, @ai-sdk/openai, next, react, tailwind
next.config.ts
tsconfig.json
tailwind.config.ts
postcss.config.js
.gitignore
README.md
RULES.md                      # AI agent rules
CONTEXT.md                    # architecture for the agent
DESIGN.md                     # design tokens
app/
  layout.tsx                  # html shell, dark mode default
  globals.css                 # Tailwind + CSS custom properties
  page.tsx                    # 'use client', useChat hook, scroll, error UI
  api/chat/route.ts           # streamText, lazy env check, OpenAI by default
components/
  ChatMessage.tsx             # bubble + streaming cursor
  ChatInput.tsx               # input + send/stop button
  EmptyState.tsx              # "How can I help today?"
```

## How a typical successful run looks now

The 20 runs cluster around the same shape. Pulling `run13` (median
elapsed) as a representative:

```
1. read_file: components/EmptyState.tsx
2. read_file: components/ChatInput.tsx
3. multi_edit:                                 # both files in one call
   - components/EmptyState.tsx (3 hunks)
   - components/ChatInput.tsx (1 hunk)
4. shell: npm run build                       # verification
```

That's it. Four tool calls, two of which are `read_file`, one
`multi_edit`, one `shell` for verification. Compare to the old scaffold
where the average run made 38 tool calls, 12 of them shell.

## Why this matters beyond chatbot reliability

A 100% scaffold establishes a cleaner reference point for evaluating
prompt and model changes. When a future sweep shows chatbot
completion drift down to 90%, we know it's a real regression — not
sampling noise on top of a 15%-baseline scaffold. The N=20 confidence
interval at 100% completion (Wilson 95%: 80%-100%) is informative.

## Updated cross-scaffold picture

| scaffold | best run config | completion | mean elapsed | std confidence |
|----------|-----------------|------------|--------------|----------------|
| vanilla  | Codebase Auto N=20 | 20/20 (100%) | 18s | tight |
| svelte   | Codebase Auto N=20 | 20/20 (100%) | 43s | tight |
| **chatbot (slim)** | Codebase Auto N=20 | **20/20 (100%)** | **57s** | tight |
| react    | Codebase Auto N=20 | 19/20 (95%) | 66s | 1 max-turns outlier |
| next     | Codebase Auto N=20 | 19/20 (95%) | 240s | 1 was harness validator bug, real result probably 20/20 |

**All five scaffolds at 95%+ on Codebase Auto.** First time we've
had this picture.

## Heavyweight scaffold preserved

`scaffold-chatbot-pro` (the renamed shadcn-chatbot-kit) is still in
the tree for users who want the full registry experience. The
validator and orientation know about both:

- `scaffold-chatbot` orientation: "slim Next.js + AI SDK"
- `scaffold-chatbot-pro` orientation: explicitly says it requires
  pnpm and points users at the slim version if they don't have it

If someone genuinely needs the 50-component shadcn library and is
willing to set up pnpm, the pro variant is there. For everyone else,
slim is the right default.

## Open follow-ups

1. **Investigate the 1 react max-turns outlier** at N=20. With
   100% on three scaffolds and 95% on react, the one failure is
   the obvious next thing to characterize. Pull its trace and read
   the conversation.
2. **Re-run scaffold-next with the validator fix.** N=20 was on the
   old validator; the 1 failure was the same harness bug as chatbot.
   Should be 20/20 now.
3. **Cross-model on the slim chatbot.** Run Sonnet 4.6 and GPT-OSS
   120B at N=10 to see if they hit similar reliability or if Codebase
   Auto has scaffold-specific advantages.
4. **Migrate the `pnpm` env-block guidance.** The system prompt still
   says "pnpm not installed; use npm." That's true for everyone using
   the slim scaffold; users on `scaffold-chatbot-pro` need pnpm
   installed locally and the orientation now flags this. Maybe move
   pnpm-availability detection out of the prompt entirely and into a
   pre-flight check in the harness.

## Commits

```
283c979 feat(scaffold-chatbot): replace heavy kit with slim Vercel-AI-SDK starter
a055c35 fix(harness+prompt): four fixes from the 100-trace deep dive
8edcd01 docs(benchmarks): deep dive — what 100 traces taught us
1da3479 docs(benchmarks): cross-model + codebase-auto N=20 finale write-up
```
