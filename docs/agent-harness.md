# The Agent Harness — Codebase's Upper-Harness Governor

> A small, focused layer that watches the AI agent loop in real time and intervenes when the model gets stuck. Inspired by Claude Code's `query/tokenBudget.ts`, adapted for our platform's failure modes.
>
> Last updated: 2026-04-25. This is a living document — patterns and thresholds change as we observe more builds.

## What it is

The "upper harness" sits *above* the LLM call — a thin layer between our agent loop and the provider clients (Cerebras, Groq, Qwen, MiniMax, Anthropic). Each turn, the agent calls the model, executes the resulting tool calls, then asks the harness *"what now?"* The harness can answer one of three things:

- **passthrough** — the turn made progress, do whatever you'd normally do
- **continue** — inject a synthetic `user` message ("your next response MUST include a tool call") and run another turn
- **stop** — break out of the loop with a structured reason; surface to the user

The decision is made from per-turn signals (had tool calls? made real progress? was the text similar to last turn? are tasks still pending?) plus per-build counters (how many times did we touch this file? how many of these calls failed?).

It's small on purpose. The actual decision logic is ~400 lines of pure functions. The agent loop owns the iteration; the harness owns "should we keep going?"

## Why it exists

Before the harness, our 120-second idle-event watchdog was the only protection against runaway turns. It catches the worst case (model stops emitting events entirely) but it's a catastrophic safety net — by the time it fires, you've already burned 2 minutes of a user's build watching them stare at scrolling text.

The patterns that motivated the harness, all observed in production with mid-tier models (qwen-3.6-27b, gpt-oss-120b):

1. **Text-only stalls.** Model emits "Let me create that file. The MarioGame component imports from `./game` which doesn't exist yet. Let me write the entire game engine now." — and then *just stops*. Never calls `write_file`. Idle watchdog kills the turn at 120s. User sees a wall of words and no result.

2. **Stuck exploring.** Model calls `read_file` 5+ times in a row, never writes anything. Always investigating, never producing.

3. **Stopped early.** Model marks one task complete, says "all done", but the task panel still has 4 pending tasks. Build technically completed, but didn't.

4. **Repeat-file thrashing.** Model writes `App.svelte` once, edits it, edits it again, edits it again, edits it again. Same file, increasingly desperate edits. The build is in a local minimum it can't escape.

5. **Tool-error spirals.** Model calls `read_file` on `/missing.txt`, gets `Error: File not found`, calls `read_file` on `/missing.txt` again, gets the same error, repeats. Without intervention this can go on for 50+ turns.

A capable frontier model (Sonnet 4.6, Opus 4.7) recognizes most of these and self-corrects. A 27B-class model often cannot. The harness imposes structure externally so smaller models behave more like big ones.

## Architecture

Three files, plus integration points:

```
web/backend/agent/
├── governor.js           # Pure decision logic. ~400 lines.
├── agentLoop.js          # Calls governor.onTurnEnd() at each turn.
├── nativeStreamProcessor.js   # Constructs the governor + emits telemetry at build end.
└── buildEventProcessor.js     # Translates governor events into WS messages.
```

Plus:

```
web/app/workspace/
├── hooks/useBuildNarrator.ts        # Frontend handler for build-governor WS events.
└── components/BuildNarratorChat.tsx # Renders nudge/stop bubbles in the build pane.
```

Data flow per turn:

```
1. agentLoop calls provider.streamChat() → model produces tool_calls + text
2. agentLoop executes the tool calls → toolResults
3. agentLoop calls governor.onTurnEnd({ assistantContent, toolCalls, toolResults, ... })
4. Governor returns one of: { action: 'passthrough' } | { action: 'continue', nudge, reason } | { action: 'stop', reason, detail }
5. agentLoop:
     - passthrough → loop continues
     - continue → conversation.addMessage(nudgeMsg); loop continues
     - stop → yield GOVERNOR_STOP, DONE; return
6. buildEventProcessor receives GOVERNOR_NUDGE / GOVERNOR_STOP events
7. Emits 'build-governor' WS event with a user-friendly message
8. Frontend renders an italicized system-style bubble in the narrator chat
```

Per build:

```
1. nativeStreamProcessor creates governor with isGovernorEnabled(session)
2. Passes to agentLoop
3. After loop ends, calls governor.summary()
4. Emits 'build-governor-summary' WS event + structured log line
```

The governor is **per-build state**. A new instance is created for every turn invocation. Counters reset on a new build via `resetTasks()` on the session, which fires the `build-task-list-snapshot` WS event with `tasks: []` — that's the "build started" signal the frontend uses too.

## The decision contract

The governor exposes one main method:

```js
governor.onTurnEnd({
  turn,                // 0-indexed turn number
  assistantContent,    // the model's visible text (thinking already stripped)
  toolCalls,           // accumulator from this turn (array, possibly empty)
  toolResults,         // results of executing those calls (array, possibly empty)
  finishReason,        // provider-reported finish reason ('stop', 'tool_calls', etc.)
});
```

Returns:

```js
// Made progress, no concerns
{ action: 'passthrough' }

// Inject a synthetic user message and keep looping
{
  action: 'continue',
  reason: 'text-only' | 'no-progress' | 'stopped-early',
  nudge: '<the message to inject>',
  nudgeCount: 1,  // how many nudges issued so far this build
}

// Halt the loop with a structured reason
{
  action: 'stop',
  reason: 'repeated-output' | 'too-many-nudges' | 'repeat-file-touch' | 'tool-error-spiral',
  detail: { /* shape varies by reason */ },
  nudgeCount: 0,
}
```

Plus a build-end snapshot:

```js
governor.summary();
// {
//   enabled: true,
//   intervened: true,
//   totalNudges: 6,
//   nudgesByReason: { 'text-only': 5, 'stopped-early': 1 },
//   firstInterventionTurn: 6,
//   hotFiles: [{ path: 'App.svelte', count: 4 }],
//   flakyTools: [{ signature: 'read_file:9a650c60', count: 2 }],
// }
```

## The patterns

Each pattern is independent. The governor checks them in a fixed order on every turn end. The first matching detection wins.

### 1. Tool-error spiral (stop)

**Detects:** Same tool name + same arguments producing the same error 3 times.

**Mechanism:** When `toolResults` contains an entry where `output.startsWith('Error:')`, hash the corresponding tool call's name+arguments into a short signature. Increment a per-signature counter. After 3 strikes, stop.

**Why:** A nudge can't help the model recover from "the file you keep trying to read does not exist." Stopping is the right call.

**Detail surfaces in UI:** *"Stopping — the model retried `read_file` 3× with the same error."*

### 2. Repeat-file-touch (stop)

**Detects:** Model wrote/edited the same path 6+ times in one build.

**Mechanism:** Per-build `Map<path, count>` incremented on every `write_file`, `edit_file`, or `multi_edit` that names the path. `read_file` deliberately doesn't count — re-reading is fine.

**Why:** Models that can't reach a working state often thrash on the same file with conflicting edits. Threshold of 6 (not 4 — see "tuning" below) sits past legitimate polish iterations.

**Detail surfaces in UI:** *"Stopping — the model rewrote `src/App.svelte` 6× without making forward progress."*

### 3. Text-only stall (nudge)

**Detects:** Turn had no tool calls AND assistant text ≥ 120 characters AND tasks still pending.

**Mechanism:** When the agent loop's "no tool calls" branch is reached, check trimmed content length and `hasPendingWork(session)`. If both, inject:

> Your previous response described what you would do but did not call any tools. The build only progresses when you call write_file, edit_file, multi_edit, or task_update. Your next response MUST include at least one tool call. Do not summarize, plan, or explain — act. If you genuinely cannot proceed, call task_update with a status change so the user can see the blocker.

**Why:** Mid-tier models often verbalize plans instead of executing them. The nudge converts narration mode into action mode. Short and imperative — long nudges blend in with the model's own thinking.

### 4. No-progress chain (nudge)

**Detects:** 3+ consecutive turns with tool calls, but none of those tools are "progress tools" (`write_file`, `edit_file`, `multi_edit`, `task_update`, `generate_image`).

**Mechanism:** Counter increments on any turn with tool calls but no progress tools. Resets on a productive turn. After 3, nudge:

> You've made several tool calls in a row without writing or editing any files. Reading and listing don't move the build forward. Your next response MUST include a write_file, edit_file, or multi_edit call. Stop exploring and start producing.

**Why:** Distinguishes "model is exploring (briefly OK)" from "model is exploring forever (not OK)." A single read-heavy turn is fine; three in a row is a problem.

### 5. Stopped-early (nudge)

**Detects:** Turn has no tool calls AND text is short (or empty) AND there are still pending or in_progress tasks on the panel.

**Mechanism:** Inverse of the wrap-up check. The nudge:

> You stopped without finishing — there are still tasks marked pending or in-progress on the panel. Pick up the next task and continue. Do not summarize what's left, just keep working through it. Use task_update to mark a task in_progress, complete the work with the file tools, then task_update to completed. Repeat until the panel is clear.

**Why:** Mirrors Claude Code's `tokenBudget.ts` continuation pattern: model used <90% of budget but stopped → "keep working." We key off task panel state instead of output tokens because tasks are our user-visible truth.

### 6. Repeated output (stop)

**Detects:** First 200 characters of two consecutive turns are identical.

**Mechanism:** Cheap signature-based check. If matched, the nudge isn't landing — another nudge would just produce the same response. Stop.

**Why:** Loop protection. If output is bit-identical across turns, no amount of nudging will change it.

### 7. Too-many-nudges (stop)

**Detects:** 3+ nudges issued in this build with no productive turn between any of them.

**Mechanism:** Hard cap. The 3-strike rule. Counter resets on every productive turn.

**Why:** Insurance. Even if individual detections work, the model might just be fundamentally unable to progress. After 3 nudges, give up.

### Wrap-up immunity (passthrough)

**Detects:** All tasks on the panel are `completed` or `deleted`.

**Mechanism:** `isWindingDown(session)` returns true when tasks exist and are all done.

**Why:** A healthy build's last turn is naturally text-only ("Here's your Svelte counter app, all yours to tinker with…"). Without this check, the governor would nudge the model into pointlessly calling tools again. Hard-learned: this was a false positive in v1's first smoke test.

## Order of evaluation

```
onTurnEnd called
├── Tool-error spiral check (regardless of progress)
├── If made progress (write_file/etc):
│   ├── Update file-touch counter, maybe stop
│   ├── Reset all nudge counters
│   └── PASSTHROUGH
├── If had tool calls but no progress:
│   ├── Increment no-progress counter
│   ├── If ≥ 3, NUDGE 'no-progress'
│   └── Otherwise PASSTHROUGH
├── (No tool calls at all from here down)
├── Repeated output check → STOP
├── Wrap-up check → PASSTHROUGH
├── Long text-only check → NUDGE 'text-only'
├── Pending work + short text → NUDGE 'stopped-early'
└── Default → PASSTHROUGH
```

## The synthetic-message contract

When the governor returns `{ action: 'continue', nudge, ... }`, the agent loop adds it to the conversation as:

```js
{
  role: 'user',
  content: nudge,
  _governor: { kind: 'nudge', reason, nudgeCount }
}
```

The model sees it on the next turn — that's the whole point. But:

- **Persistence layers strip it.** `appendToConversationFile` and `writeConversationFile` filter messages with `_governor` set before writing to `CONVERSATION.md` and the Convex `messages` table. Otherwise the saved transcript would show the user appearing to say "Your previous response described what you would do but did not call any tools…", which is confusing and bad data for fine-tuning.

- **Build-pane UI doesn't show them as user messages.** The narrator chat surfaces them as a *different* message type (italicized, no avatar, purple/red border) so the user understands "this is the platform, not me, talking."

- **The model's view is unchanged.** `conversation.getMessages()` returns the full message list including governor nudges. The filtering is only at output boundaries.

## Telemetry

At build end, NSP calls `governor.summary()` and emits two artifacts:

**Structured log line** for production observability:

```
{ "level": "info", "module": "NativeStreamProcessor", "msg": "Governor summary",
  "sessionId": "...", "doneReason": "complete",
  "enabled": true, "intervened": true, "totalNudges": 6,
  "nudgesByReason": { "text-only": 5, "stopped-early": 1 },
  "firstInterventionTurn": 6, "hotFiles": [], "flakyTools": [] }
```

**WS event** `build-governor-summary` for the frontend to render (e.g. a future devtools panel showing "the harness fired 6 nudges and recovered the build"):

```json
{
  "type": "build-governor-summary",
  "enabled": true,
  "intervened": true,
  "totalNudges": 6,
  "nudgesByReason": { "text-only": 5, "stopped-early": 1 },
  "firstInterventionTurn": 6,
  "hotFiles": [],
  "flakyTools": []
}
```

This is what answers questions like:
- What % of builds had governor activity?
- Which reasons are most common per model?
- Are nudges actually leading to recovery, or do they always end in stop?
- Which models tend to spiral on which tools?
- What's the median first-intervention-turn?

We don't have a Convex schema for this yet — it's logs-only. That's the natural next iteration.

## What we borrowed from Claude Code

The shape is directly inspired by `claude-code/src/query/tokenBudget.ts`:

- **Pure decision functions.** Their `checkTokenBudget()` is ~50 lines, returns `{ action: 'continue', nudgeMessage, ... }` or `{ action: 'stop', completionEvent }`. Our `onTurnEnd()` follows the same shape.
- **State held externally.** Their `BudgetTracker` is a closure-held object that the loop passes back in each iteration. Our governor instance holds its state in closure scope.
- **Synthetic user-message nudges.** They inject `"Stopped at X% of token target. Keep working — do not summarize."` as a user role message with `isMeta: true`. We do the same with `_governor` instead of `isMeta` (semantically identical, different name to match our codebase).
- **Diminishing returns / cap on continuations.** Their `MAX_RETRIES`-style cap is our `MAX_NUDGES_PER_BUILD = 3`.
- **Single decision point per turn.** Their loop calls the budget check once per iteration. Ours calls `governor.onTurnEnd()` once per iteration.

What we did *differently* because our context is different:

- **They check token budget; we check task panel state.** Their model has a configured output-token budget. Our build is "done when the user-visible task panel is empty." Different signals, same shape.
- **More detection patterns.** Their tokenBudget is one signal: stopped too early. We have six because we see more failure modes (mid-tier models exhibit patterns frontier models don't).
- **UI surfacing.** Their harness intervenes silently from the user's view. Ours surfaces every nudge/stop in the build pane so the user knows the platform is helping.
- **No subagent delegation.** Their `coordinator/` and `services/AgentSummary/` handle multi-agent orchestration. We don't — single agent per build for now.

What we explicitly *didn't* take (yet):

- `autocompact` / `microcompact` / `snip` — we have a simpler context-management layer (`chatContextManager.js`).
- `stopHooks` user-defined hooks — interesting future direction; not yet relevant for our use case.
- `upstreamproxy` — a CONNECT→WebSocket relay for sandboxed-container tool subprocesses. Solves a different problem (sandboxing + auth) than agent-loop governance.
- Anthropic Computer Use cleanup hooks — we don't run CU.

## Tunables

All thresholds are constants at the top of `governor.js`. The values we landed on after smoke testing:

```js
MIN_TEXT_FOR_NUDGE         = 120  // text-only stall threshold (chars)
MAX_NUDGES_PER_BUILD       = 3    // 3-strike cap
REPEAT_OUTPUT_THRESHOLD    = 200  // first N chars to compare across turns
MAX_NON_PROGRESS_TURNS     = 3    // tolerance for explore-only chains
MAX_FILE_TOUCHES           = 6    // bumped from 4 after a false positive
MAX_TOOL_ERROR_REPEATS     = 3    // same call+args failing → spiral
```

Lessons from tuning:

- **MIN_TEXT_FOR_NUDGE = 60 was too eager.** A clean wrap-up sentence ("All set, the counter is wired up.") tripped it. 120 sits past short summaries.
- **MAX_FILE_TOUCHES = 4 was too eager.** Mid-tier models legitimately polish a file 3-4× during a working build (write → fix lint → tweak styles → tweak styles again). 6 only catches actual thrashing.
- **MAX_NUDGES_PER_BUILD = 3 holds up.** In our biggest stress test the governor fired 6 nudges and recovered the build — but those were across MULTIPLE non-consecutive nudge chains, with productive turns resetting the counter between. The 3-strike rule applies to *consecutive without productivity*, not absolute total.

## Enabling / disabling

Two ways to turn it on:

```bash
# Process-wide
FEATURE_AGENT_GOVERNOR=1 pm2 restart codebase-backend
```

```js
// Per-session — for A/B testing without affecting other users
session._governorEnabled = true;
```

The check lives in `governor.js#isGovernorEnabled()`. Both are read at session start; flipping mid-build doesn't take effect until the next build.

## What's not in it (yet)

Honest list of gaps:

- **Streaming-level intervention.** Today the governor acts at *turn end*. A bigger lever is mid-stream — abort the LLM request after N seconds of pure thinking with no `tool_calls_start` event, retry with a stronger prefix. Catches stalls before the wasted tokens even complete. Bigger refactor though — has to live in `providers.js` not the loop.
- **Per-model thresholds.** Different models have different stall personalities. minimax-m2.7 doesn't stall the way qwen3.6-27b does; thresholds tuned for qwen are slightly too eager for minimax. The governor accepts a `session` ref but doesn't currently branch on `session.model`.
- **Cost ceiling.** Per-build $ cap that stops at the harness layer regardless of what the model is doing. Lower priority while we're mostly on free Cerebras; matters more once paid models (Anthropic, OpenAI) carry significant traffic.
- **Cross-build learning.** "This scaffold + this prompt-shape + this model has historically stalled at turn 8" → preemptively stricter thresholds. Out of scope for now.
- **Persistent governor state across resume.** If a session is restored from disk mid-build, the governor counters reset. Probably fine in practice; mention for completeness.
- **Convex schema for telemetry.** Right now `build-governor-summary` is logs-only. Storing it in Convex unlocks "what % of builds intervened" dashboards.

## Building your own

If you're writing a harness for your own agent loop, the high-leverage moves we'd recommend, ranked:

1. **Own the model call surface.** You can't add a governor over `streamChat()` if every code path makes its own raw fetch. We unified ours into `providers.js#createProviderClient()` first; the governor work was easy after that.
2. **Get a single decision point per turn.** Don't scatter checks across the loop. Pick one place where you ask "what now?" and put all the logic there. We chose end-of-turn (after tool execution); Claude Code does too.
3. **Synthetic user-message injection.** This is the workhorse pattern. Tag injected messages with a metadata flag so persistence layers can strip them. It changes the model's behavior on the next turn at zero cost.
4. **Hard caps on every detection.** You will guess wrong about thresholds. The 3-strike cap means false positives cost you 3 extra turns, not 100. Worth the tiny overhead.
5. **Surface to the user.** Silent harness intervention is uncomfortable when it goes wrong. We render every nudge/stop as a "Codebase noticed X and asked the model to Y" bubble. Builds trust.
6. **Telemetry from day one.** You can't tune thresholds you can't measure. Even just structured log lines with stable field names beats nothing — you can grep and aggregate later.
7. **Start with one detection.** Ours v1 only had text-only-stall + repeated-output. That alone caught most of the worst stalls. The other five came from specific incidents we observed.

What you can probably skip until you have signal:

- Token-level streaming inspection. Turn-level is fine for v1; mid-stream needs real provider plumbing.
- Per-model branching. Start with one threshold for all models; differentiate when telemetry tells you to.
- Fancy diminishing-returns math. The hard cap captures most of the same value.
- Multi-agent / subagent coordination. Single-agent governance first.

## File-by-file reference

For the curious:

```
web/backend/agent/governor.js
  Pure decision logic. createGovernor(), onTurnEnd(), summary(). Helpers
  for tool-call signatures and path extraction. Thresholds at the top.
  No I/O, no async — pure state machine for testability.

web/backend/agent/agentLoop.js
  Where governor.onTurnEnd() is called (twice — once after tool
  execution, once on text-only branch). Handles the 'stop' / 'continue'
  / 'passthrough' decision and yields GOVERNOR_NUDGE / GOVERNOR_STOP
  events to the consumer.

web/backend/agent/nativeStreamProcessor.js
  Constructs the governor with isGovernorEnabled() check. Calls
  governor.summary() at build end and emits the WS event.

web/backend/agent/buildEventProcessor.js
  Translates GOVERNOR_NUDGE / GOVERNOR_STOP events into 'build-governor'
  WS messages with user-friendly text via governorMessageForUser().

web/backend/agent/conversationFile.js
  stripGovernorMessages() filters out _governor-tagged messages before
  persistence. Single helper, called from both append and write paths.

web/app/workspace/hooks/useBuildNarrator.ts
  React hook. handleGovernorEvent() pushes a 'governor' role message
  into the chat history.

web/app/workspace/components/BuildNarratorChat.tsx
  Renders 'governor' role messages as italicized system-style lines
  with a colored left border (purple = nudge, red = stop). Distinct
  from 'narrator' (assistant) and 'user' bubbles.
```

## Numbers from production

From our smoke tests on qwen-3.6-27b builds (April 2026):

- **Nudge recovery rate** on healthy-but-stalling builds: ~90% (governor fires, model recovers, build completes)
- **Wall-clock impact when no intervention**: zero — governor is pure functions, no extra latency on healthy turns
- **Wall-clock impact when intervening**: one extra turn per nudge (~5-15s typical)
- **False positive rate (post-tuning)** on healthy builds: ~0% in current smoke tests (we hit one in development; threshold bump fixed it)
- **Builds rescued from idle-timeout**: ~2 of every 10 in our test runs would have hit the 120s watchdog without the harness

These numbers are from a small sample (~20 total smoke builds). They'll firm up as we accumulate production traffic.

---

*This document describes the harness as of 2026-04-25. The architecture is intentionally small; expect changes to thresholds and additions of new detection patterns as we learn more.*
