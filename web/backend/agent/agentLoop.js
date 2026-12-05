/**
 * Core Agentic Loop — Chat Completions Edition
 *
 * The heart of the native backend. This is a faithful reimplementation of
 * Codex's agentic loop (codex.rs run_turn + try_run_sampling_request)
 * built for Chat Completions instead of Responses API.
 *
 * Codex's loop in ~30 words:
 *   loop { send history → stream response → if tool calls, execute & continue;
 *          if just text, break; if context full, compact & continue }
 *
 * Our loop does the same, plus:
 *
 * IMPROVEMENT: Structured event emission via AsyncGenerator. Codex emits
 * events through a channel system that requires Rust async plumbing.
 * We use JS async generators — callers just `for await (const event of loop)`.
 *
 * IMPROVEMENT: Tool call validation before execution. Codex trusts the model's
 * JSON completely and crashes on malformed arguments. We validate and return
 * a helpful error to the model so it can retry with correct arguments.
 *
 * IMPROVEMENT: Per-turn timing and token tracking. Codex tracks aggregate
 * usage but not per-turn metrics. We emit detailed stats for each turn
 * so the UI can show real-time progress.
 *
 * IMPROVEMENT: Graceful degradation on compaction failure. If the summarization
 * call fails, Codex aborts the session. We log the failure, skip compaction,
 * and let the next turn try naturally — it might work with the model's
 * native context handling, or the model will produce a shorter response.
 */

import { createLogger } from '../lib/logger.js';
import { isToolFailure } from './toolOutcome.js';
import { sanitize as sanitizeSecrets } from './promptSanitizer.js';
import { captureError } from '../lib/sentry.js';
import { accumulateToolCallDeltas, extractThinking } from './streamParser.js';
import { isTurnResetChunk } from './providerFallback.js';
import { PARALLEL_SAFE_TOOLS, withoutBackendTools } from './toolDefinitions.js';
import { getOrCreateCtxManager, isChatContextManagerEnabled } from './chatContextManager.js';
import { buildNudgeMessage, createGovernor } from './governor.js';
import { postEditReminderKinds, steeringMessageSource } from './steeringSources.js';
import { buildTasksOf } from './buildRun.js';
import { BuildPhase } from './buildPhase.js';
import { transitionPhase } from './buildRuntimeState.js';
import { isPotentiallyDestructiveCommand } from './protectedPathGuard.js';
import { isGameScaffold } from '../services/scaffoldResolver.js';

const log = createLogger('AgentLoop');

/**
 * Maximum agentic turns before forcing a stop. Q-15 Phase 1 raised this
 * from 50 → 100 so multi-page builds can finish in a single session.
 * Plan-based gating still happens upstream (creditService); this is the
 * absolute safety ceiling against runaway tool loops.
 */
const DEFAULT_MAX_TURNS = 100;

/**
 * Q-15 Phase 1: emit a single WARNING event when the agent crosses 80% of
 * its turn budget so the UI can surface a "consider wrapping up" hint.
 */
const TURN_WARNING_FRACTION = 0.8;

/**
 * Cap for the required-tool reminder loop (audit A6) — after this many
 * nudges the model is not going to comply; exit with an honest reason.
 */
const REQUIRED_TOOL_NUDGE_LIMIT = 5;

/**
 * Per-turn deadline for the model to commit to its first tool_call delta
 * when toolChoice is 'required'. GLM/MiniMax-style reasoning models
 * occasionally stream <think> tokens for many minutes without ever
 * emitting a tool call — the idle rule never fires (chunks keep
 * arriving) and the build deadline fires only after 20 min. Cutting
 * the stream off here lets nativeStreamProcessor's
 * zero-tool-turn watchdog re-prompt the model with a stronger directive,
 * salvaging the build in seconds instead of minutes.
 */
const NO_TOOL_CALL_DEADLINE_MS = 90_000;

export function shouldBoundNoToolStream(toolChoice, scaffoldId) {
  return toolChoice === 'required' || isGameScaffold(scaffoldId);
}

/**
 * Detect a provider streaming the same malformed fragment forever. Turn-level
 * governor checks cannot help until the stream ends, so keep this bounded and
 * cheap: only inspect the recent tail and require 12 exact repeats.
 */
export function hasPathologicalStreamTail(value) {
  const tail = String(value || '').slice(-8_192);
  if (tail.length < 192) return false;
  for (let width = 8; width <= 128; width++) {
    const unit = tail.slice(-width);
    let repeats = 1;
    for (let end = tail.length - width; end >= width; end -= width) {
      if (tail.slice(end - width, end) !== unit) break;
      repeats++;
      if (repeats >= 12) return true;
    }
  }
  return false;
}


/**
 * Sum a provider usage chunk into the turn's accumulator. A mid-stream
 * provider fallback emits usage for BOTH hops in one turn; overwriting lost
 * the primary hop's tokens from billing entirely (audit A5).
 */
export function accumulateUsage(total, usage) {
  if (!usage) return total;
  if (!total) return { ...usage };
  const sum = { ...total };
  for (const key of ['prompt_tokens', 'completion_tokens', 'total_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'cached_content_token_count']) {
    if (usage[key] != null || sum[key] != null) sum[key] = (sum[key] || 0) + (usage[key] || 0);
  }
  for (const key of ['cached_tokens', 'cache_write_tokens']) {
    const count = usage.prompt_tokens_details?.[key];
    if (count != null || sum.prompt_tokens_details?.[key] != null) {
      sum.prompt_tokens_details = {
        ...(sum.prompt_tokens_details || {}),
        [key]: (sum.prompt_tokens_details?.[key] || 0) + (count || 0),
      };
    }
  }
  const validCost = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (validCost(total.cost) || validCost(usage.cost)) {
    sum.cost = (validCost(total.cost) ? total.cost : 0) + (validCost(usage.cost) ? usage.cost : 0);
    sum.costIsPartial = total.costIsPartial === true || usage.costIsPartial === true
      || !validCost(total.cost) || !validCost(usage.cost);
  }
  return sum;
}

/**
 * Sum a usage chunk into a per-served-model map. The fallback wrapper tags
 * usage with the model that produced it; untagged usage came from the model
 * the loop asked for.
 */
function addServedUsage(byModel, chunk, requestedModel) {
  const servedModel = chunk.servedModel || requestedModel;
  byModel.set(servedModel, accumulateUsage(byModel.get(servedModel), chunk.usage));
}

/**
 * Usage for a turn the provider never reported usage for: cut off by a stream
 * guard, aborted, or killed by a stream error after it started. The provider
 * still processed the prompt and generated what streamed, so bill an estimate
 * (prompt from the conversation estimate, output at ~4 chars per token).
 */
function estimateCutOffTurnUsage(conversation, outputChars) {
  const promptTokens = Math.max(0, Number(conversation.estimateTotalTokens?.()) || 0);
  const completionTokens = Math.ceil(Math.max(0, outputChars) / 4);
  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: promptTokens + completionTokens,
    estimated: true,
  };
}

/** How often a running tool batch reports activity to the idle watchdog. */
const TOOL_ACTIVITY_HEARTBEAT_MS = 30_000;

/** Run work while reporting activity at its start, periodically, and its end. */
async function withActivityHeartbeat(onActivity, work) {
  if (typeof onActivity !== 'function') return work();
  const touch = () => {
    try { onActivity(); } catch { /* reporting must never fail the batch */ }
  };
  touch();
  const heartbeat = setInterval(touch, TOOL_ACTIVITY_HEARTBEAT_MS);
  try {
    return await work();
  } finally {
    clearInterval(heartbeat);
    touch();
  }
}

/**
 * Aggregate cap on tool-result chars added to the conversation in one turn.
 * Single results are already capped by toolHandlers (~30K + disk persist);
 * this guards the many-tools case (e.g. 10 shell calls × 30K = 300K chars
 * ≈ 80K tokens landing in context at once). Past the budget, later results
 * keep a head plus an explicit "re-run if needed" notice.
 */
const TURN_TOOL_RESULT_BUDGET_CHARS = 100_000;
/** Head retained for results truncated by the per-turn budget. */
const TURN_BUDGET_TRUNCATED_HEAD_CHARS = 2_000;

/**
 * Max-output-tokens recovery — modeled on Claude Code's escalate→recover
 * ladder (query.ts max_output_tokens_escalate / _recovery). A `length`
 * finish_reason means the model ran OUT of per-turn output budget mid-
 * response. For a build agent that almost always means a write_file's
 * `content` arg got truncated (→ invalid-JSON tool args → wasted turns and
 * abort spirals) or a closing text turn was cut off (→ silently half-built
 * project). Rather than let either happen:
 *
 *   Stage 1 — escalate the per-call output cap to ESCALATED_MAX_TOKENS and
 *             silently retry the same turn (once per run; the larger cap
 *             then sticks for the rest of the build).
 *   Stage 2 — if even the escalated cap overruns, commit any clean partial
 *             text and inject a "resume, break into smaller pieces" reminder,
 *             up to MAX_OUTPUT_TOKENS_RECOVERY_LIMIT times per episode.
 *   Stage 3 — give up and let the turn end normally (partial > infinite loop).
 *
 * The registry default cap (providers/registry.js) is the normal budget;
 * this is the ceiling we retry at when that proves too small.
 */
const ESCALATED_MAX_TOKENS = 64_000;
const MAX_OUTPUT_TOKENS_RECOVERY_LIMIT = 3;

/**
 * Event types emitted by the agentic loop.
 * @enum {string}
 */
export const AgentEvent = {
  /** LLM is being called (start of a turn) */
  TURN_START: 'turn_start',
  /** Model thinking/reasoning (hidden from user by default) */
  THINKING_DELTA: 'thinking_delta',
  /** Text content streaming from the LLM */
  TEXT_DELTA: 'text_delta',
  /** Complete assistant message received (may include tool calls) */
  ASSISTANT_MESSAGE: 'assistant_message',
  /** Tool calls are about to be executed */
  TOOL_CALLS_START: 'tool_calls_start',
  /** A single tool call is starting */
  TOOL_EXECUTING: 'tool_executing',
  /** A single tool call completed */
  TOOL_RESULT: 'tool_result',
  /** All tool calls for this turn completed */
  TOOL_CALLS_DONE: 'tool_calls_done',
  /** Token usage update from the LLM */
  USAGE: 'usage',
  /** History was compacted (summarized) */
  COMPACTED: 'compacted',
  /** Approaching the turn-budget ceiling (Q-15 — fired once at 80%) */
  WARNING: 'warning',
  /** Runtime/user steering messages were injected before the next model call */
  STEERING_MESSAGES: 'steering_messages',
  /** Governor injected a synthetic user message (upper-harness nudge) */
  GOVERNOR_NUDGE: 'governor_nudge',
  /** Governor decided to stop the loop (e.g. repeated output, too many nudges) */
  GOVERNOR_STOP: 'governor_stop',
  /** Entire agentic run is complete */
  DONE: 'done',
  /** An error occurred */
  ERROR: 'error',
};

/**
 * Run the agentic loop.
 *
 * This is an async generator that yields events as the agent works.
 * The caller drives the loop by iterating:
 *
 *   for await (const event of agentLoop(options)) {
 *     switch (event.type) {
 *       case 'text_delta': ws.send(...); break;
 *       case 'tool_executing': ws.send(...); break;
 *       // etc.
 *     }
 *   }
 *
 * The loop runs until:
 *   - The model produces a text response with no tool calls (success)
 *   - maxTurns is reached (safety limit)
 *   - The signal is aborted (user cancellation)
 *   - A fatal error occurs
 *
 * @param {object} options
 * @param {object} options.provider - Provider client (from createProviderClient)
 * @param {string} options.model - Model ID
 * @param {import('./conversationManager.js').ConversationManager} options.conversation - Conversation manager
 * @param {Array} options.tools - Tool definitions array
 * @param {object} options.toolHandlers - Map of tool name → async handler function
 * @param {AbortSignal} [options.signal] - Cancellation signal
 * @param {number} [options.maxTurns=100] - Maximum agentic turns
 * @param {number} [options.temperature] - Sampling temperature
 * @param {'auto'|'required'|'none'} [options.toolChoice='auto'] - Force the
 *   model to emit a tool call ('required'), forbid tool calls ('none'),
 *   or leave the decision to the model ('auto'). Build turns set this
 *   to 'required' so an LLM cannot reply with text-only and stall the
 *   build pipeline — open-model design demand.
 * @param {string|null} [options.requiredToolUntilSuccess=null] - Keep tool
 * @param {number} [options.noToolCallDeadlineMs] - Per-turn deadline for a
 * required tool call. Narrow repair loops can shorten this without changing
 * the default build deadline.
 *   choice required until this named tool completes successfully. Used by
 *   bounded repairs where a refused hallucinated read must not permit a
 *   text-only exit before the required source write.
 * @param {function} [options.getSteeringMessages] - Optional callback that
 *   returns user-role messages to inject before the next model call.
 * @param {function} [options.beforeToolCall] - Optional policy hook that can
 *   refuse a tool before execution.
 * @param {function} [options.afterToolCall] - Optional observer/override hook
 *   invoked with the normalized result after execution.
 * @param {function} [options.postEdit] - Optional hook fired AFTER successful
 *   edit-class tool calls (edit_file / multi_edit / write_file). Receives
 *   `{ tool, paths, success, session, output, editBatch }` and may return a string
 *   message that gets injected into the conversation as a system reminder
 *   for the next turn — the seam for diagnostics injection (post-edit
 *   tsc/eslint runs). Failures in the hook are caught and logged; the
 *   tool result still lands in the conversation either way. Mirrors the
 *   PostEdit event in codebase-cli/v2's hooks engine.
 * @param {function} [options.onActivity] - Called while tool batches run
 *   (start, every TOOL_ACTIVITY_HEARTBEAT_MS, end). A batch yields no events
 *   until it finishes, and an idle watchdog fed only by events would abort a
 *   healthy build mid-batch.
 * @yields {object} Events with { type: AgentEvent, ...data }
 */
export async function* agentLoop(options) {
  // Every exit path — clean DONE, governor stop, thrown
  // error, abort, even the consumer abandoning the generator — must leave
  // the conversation API-valid. A committed assistant tool_calls message
  // with no tool results poisons every later loop (retry / verify / repair)
  // that reuses this conversation. The finally runs on all of those paths.
  try {
    yield* agentLoopInner(options);
  } finally {
    try {
      options?.conversation?.closeDanglingToolCalls?.();
    } catch { /* an exit path must never throw from cleanup */ }
  }
}

async function* agentLoopInner({
  provider,
  model,
  conversation,
  tools,
  toolHandlers,
  signal,
  maxTurns = DEFAULT_MAX_TURNS,
  temperature,
  session = null,
  toolChoice = 'auto',
  requiredToolUntilSuccess = null,
  noToolCallDeadlineMs = NO_TOOL_CALL_DEADLINE_MS,
  governor = null,
  beforeToolCall = null,
  afterToolCall = null,
  getSteeringMessages = null,
  postEdit = null,
  onActivity = null,
  /**
   * Optional per-turn request-body overrides: ({ turn, firstWriteSeen }) =>
   * object | null, forwarded to provider.streamChat as `paramOverrides`.
   * See agent/thinkingPolicy.js for the one policy that uses it.
   */
  turnParams = null,
}) {
  let turnWarningEmitted = false;
  // Max-output-tokens recovery state (see ESCALATED_MAX_TOKENS). `override`
  // is sticky across turns — once a build truncates we keep the larger cap
  // for the rest of the run — while the recovery counter resets after any
  // turn that finishes without hitting the cap.
  let maxOutputTokensOverride; // undefined → provider/registry default
  let outputCapEscalated = false;
  let maxTokensRecoveryCount = 0;
  const warnAtTurn = Math.max(1, Math.floor(maxTurns * TURN_WARNING_FRACTION));
  // Every loop is governed. A caller that supplies no governor (subagent,
  // review, repair pass) still gets the loop guards — identical-call
  // repetition and tool-error spirals — with the policy rules off.
  const turnGovernor = governor ?? createGovernor({
    enabled: false,
    sessionId: session?.sessionId ?? '?',
    session,
  });
  let requiredToolSucceeded = false;
  let requiredToolNudges = 0;

  for (let turn = 0; turn < maxTurns; turn++) {
    // A platform failure in a backend_* tool latches the app backend off
    // for the session; stop offering those tools from the next turn on.
    const turnTools = session?.backendUnavailable === true ? withoutBackendTools(tools) : tools;
    // Only tools advertised this turn may execute. A prompt-injected model
    // can name any handler key; the advertised list is the capability set.
    const turnToolHandlers = advertisedToolHandlers(toolHandlers, turnTools);
    if (!turnWarningEmitted && turn >= warnAtTurn) {
      turnWarningEmitted = true;
      yield {
        type: AgentEvent.WARNING,
        kind: 'turn_budget',
        turn,
        maxTurns,
        remaining: maxTurns - turn,
        message: `${maxTurns - turn} turn${maxTurns - turn === 1 ? '' : 's'} remaining. Consider wrapping up.`,
      };
    }

    // Check for cancellation
    if (signal?.aborted) {
      yield { type: AgentEvent.DONE, reason: 'aborted' };
      return;
    }

    const turnStart = Date.now();
    yield {
      type: AgentEvent.TURN_START,
      turn,
      maxTurns,
      estimatedTokens: conversation.estimateTotalTokens(),
    };

    // --- Check if compaction is needed before calling LLM ---
    if (conversation.needsCompaction()) {
      // Tier 1 (free): clear stale bulky tool results. Often enough on its
      // own — tool output is the bulk of a long build's context — and unlike
      // summarization it loses nothing the model can't re-derive. Only if
      // still over threshold do we pay for the LLM summarization pass.
      if (typeof conversation.microcompact === 'function') {
        conversation.microcompact();
      }

      if (conversation.needsCompaction()) {
        log.info('Context approaching limit, compacting', {
          tokens: conversation.estimateTotalTokens(),
          contextWindow: conversation.contextWindow,
        });

        // Build existing-state context for memory-aware compaction.
        // session._projectState is set by nativeStreamProcessor from the
        // Project State section of AGENTS.md — the agent already computed it.
        const compactOpts = {};
        if (session?._projectState) {
          compactOpts.existingState = session._projectState;
        }

        // Summarization rewrites history via an LLM call — that's the
        // 'compaction' phase (structural ops must reject, steering queues).
        transitionPhase(session, BuildPhase.COMPACTION, 'auto-compact');
        const compactionUsage = new Map();
        const compacted = await conversation.compact(async ({ messages }) => {
          // Non-streaming LLM call for summarization
          return await plainLLMCall(provider, model, messages, signal, compactionUsage, session?.sessionId);
        }, compactOpts);
        transitionPhase(session, BuildPhase.TURN, 'compact-done');
        for (const [servedModel, compactUsage] of compactionUsage) {
          yield { type: AgentEvent.USAGE, usage: compactUsage, turn, model: servedModel, phase: 'compaction' };
        }

        if (compacted) {
          yield { type: AgentEvent.COMPACTED, stats: conversation.getStats() };
        }
      }
    }

    // --- Inject steering messages before the next model call ---
    // Preview/runtime signals can arrive while the model is still working.
    // Draining them here lets the current build react on the next turn
    // instead of forcing a separate follow-up build after completion.
    if (typeof getSteeringMessages === 'function') {
      try {
        const steeringMessages = await getSteeringMessages({ turn, session });
        if (Array.isArray(steeringMessages) && steeringMessages.length > 0) {
          for (const message of steeringMessages) {
            conversation.addMessage(message);
          }
          const sources = steeringMessages.map(steeringMessageSource);
          // Loop telemetry: how often the build was steered, and by what.
          turnGovernor.onSteering?.({ turn, sources });
          yield {
            type: AgentEvent.STEERING_MESSAGES,
            turn,
            count: steeringMessages.length,
            source: 'queue',
            sources: [...new Set(sources)],
          };
        }
      } catch (err) {
        log.warn('Steering message callback failed', { turn, error: err.message });
      }
    }

    // --- Call LLM (streaming) ---
    let assistantContent = '';    // Full raw content (including thinking tags) for history
    let visibleContent = '';      // Content shown to user (thinking stripped)
    let thinkingContent = '';     // Accumulated thinking text
    const toolCallsAccumulator = [];
    let usage = null;
    const usageByModel = new Map();
    let finishReason = null;
    let streamError = null;
    let stuckThinkingAborted = false;
    // Output the provider produced this turn, for billing a cut-off turn
    // that never received a usage chunk. Zero means nothing streamed.
    let streamedOutputChars = 0;
    let receivedChunk = false;
    const cutOffUsageEvent = () => ({
      type: AgentEvent.USAGE,
      usage: estimateCutOffTurnUsage(conversation, streamedOutputChars),
      turn,
      model,
    });

    try {
      let messages = conversation.getMessages();

      // Q-14: Tier 0 relevant-files injection + Tier 1 deterministic
      // truncation. Feature-flagged so legacy sessions behave exactly as
      // before unless CHAT_CONTEXT_MANAGER_ENABLED is flipped on.
      let ctxTier = 0;
      let ctxCollapsed = false;
      if (session && isChatContextManagerEnabled()) {
        const ctxManager = getOrCreateCtxManager(session);
        if (ctxManager) {
          const prep = ctxManager.prepareContext(messages);
          ctxTier = prep.tier;
          ctxCollapsed = prep.collapsed;
          messages = prep.messages;
          try {
            const relevantMsg = await ctxManager.buildRelevantFilesMessage(messages);
            if (relevantMsg) {
              // Prepend before the latest user message so the model sees
              // the file context as part of the same turn.
              const lastUserIdx = (() => {
                for (let i = messages.length - 1; i >= 0; i--) {
                  if (messages[i]?.role === 'user') return i;
                }
                return messages.length;
              })();
              messages = [
                ...messages.slice(0, lastUserIdx),
                relevantMsg,
                ...messages.slice(lastUserIdx),
              ];
            }
          } catch (e) {
            // Relevant-files injection is best-effort — never block a turn
            // because disk went sideways.
            log.debug('relevantFiles build failed', { error: e.message });
          }
        }
      }

      log.debug('Calling LLM', {
        turn,
        model,
        messageCount: messages.length,
        estimatedTokens: conversation.estimateTotalTokens(),
        toolCount: tools.length,
        ctxTier,
        ctxCollapsed,
      });

      // Hold the original 'required' as long as the session still has
      // pending/in-progress tasks on the panel. Drop to 'auto' once the
      // panel is clear (or there were no tasks to begin with) so the
      // model can emit a closing summary on the final turn.
      //
      // Why this matters: in-house reasoning models (d4f, qwen27b) will
      // happily generate large blocks of inline HTML/CSS as visible
      // content instead of calling write_file — the model "finishes the
      // task" in prose. With required held for the duration of pending
      // work, every turn must commit to a tool call, which keeps file
      // writes flowing into the project dir.
      const sessionTasks = buildTasksOf(session);
      const tasksPending = sessionTasks.some((t) => t.status === 'pending' || t.status === 'in_progress');
      const effectiveToolChoice = requiredToolUntilSuccess && !requiredToolSucceeded
        ? 'required'
        : (toolChoice === 'required' && tasksPending ? 'required' : 'auto');

      const paramOverrides = typeof turnParams === 'function'
        ? turnParams({ turn, firstWriteSeen: turnGovernor.snapshot?.().firstWriteSeen === true })
        : null;
      const stream = provider.streamChat({
        sessionId: session?.sessionId,
        model,
        messages,
        tools: turnTools,
        toolChoice: effectiveToolChoice,
        signal,
        temperature,
        // undefined until a turn is truncated by the output cap, then raised
        // to ESCALATED_MAX_TOKENS for the remainder of the run.
        maxTokens: maxOutputTokensOverride,
        ...(paramOverrides ? { paramOverrides } : {}),
      });
      let firstChunkAt = 0;
      let sawToolCallDelta = false;

      for await (const chunk of stream) {
        receivedChunk = true;
        if (signal?.aborted) break;
        // The provider failed mid-turn and is restarting it cleanly: drop the
        // half-streamed text and partial tool calls so no call is assembled
        // from two different attempts. Usage already counted stays counted.
        if (isTurnResetChunk(chunk)) {
          assistantContent = '';
          visibleContent = '';
          thinkingContent = '';
          toolCallsAccumulator.length = 0;
          toolCallsAccumulator._activeByExtIdx?.clear();
          finishReason = null;
          sawToolCallDelta = false;
          firstChunkAt = 0;
          continue;
        }
        if (firstChunkAt === 0) firstChunkAt = Date.now();

        // Per-turn no-tool-call deadline: when the model is supposed to
        // commit to a tool call ('required') but has been streaming
        // text/thinking for too long without one, give up on this turn.
        // The downstream zero-tool-turn watchdog will re-prompt.
        if (
          shouldBoundNoToolStream(effectiveToolChoice, session?.scaffoldId)
          && !sawToolCallDelta
          && Date.now() - firstChunkAt > noToolCallDeadlineMs
        ) {
          stuckThinkingAborted = true;
          log.warn('Turn stuck: no tool_call delta after deadline', {
            turn,
            elapsedMs: Date.now() - firstChunkAt,
            deadlineMs: noToolCallDeadlineMs,
            model,
          });
          break;
        }

        const choice = chunk.choices?.[0];
        if (!choice) {
          // Usage-only chunk (final chunk with stream_options.include_usage)
          if (chunk.usage) {
            usage = accumulateUsage(usage, chunk.usage);
            addServedUsage(usageByModel, chunk, model);
          }
          continue;
        }

        const delta = choice.delta;

        // --- Reasoning content. Field name varies by provider:
        //   DeepSeek / Qwen (dashscope): `reasoning_content`
        //   vLLM / SGLang (our in-house d4f + qwen27b endpoints): `reasoning`
        // Accept both — silently dropping these chunks looks identical
        // to "model finished a turn with no output" downstream and
        // makes the governor fire stopped-early/no-progress nudges
        // for builds that are actually in mid-thinking.
        const reasoningDelta = delta?.reasoning_content ?? delta?.reasoning;
        if (reasoningDelta) {
          streamedOutputChars += reasoningDelta.length;
          thinkingContent += reasoningDelta;
          yield { type: AgentEvent.THINKING_DELTA, content: reasoningDelta };
        }

        // --- Text content (with thinking extraction) ---
        if (delta?.content) {
          assistantContent += delta.content;
          streamedOutputChars += delta.content.length;

          if (hasPathologicalStreamTail(assistantContent)) {
            stuckThinkingAborted = true;
            log.warn('Turn stuck: pathological repeated stream tail', {
              turn,
              model,
              contentLength: assistantContent.length,
            });
            break;
          }

          // Extract thinking vs visible content
          const { thinking, visible } = extractThinking(assistantContent);

          // Emit new thinking deltas
          if (thinking && thinking.length > thinkingContent.length) {
            const newThinking = thinking.slice(thinkingContent.length);
            thinkingContent = thinking;
            yield { type: AgentEvent.THINKING_DELTA, content: newThinking };
          }

          // Emit new visible text deltas
          if (visible.length > visibleContent.length) {
            const newVisible = visible.slice(visibleContent.length);
            visibleContent = visible;
            yield { type: AgentEvent.TEXT_DELTA, content: newVisible };
          }
        }

        // --- Tool call deltas ---
        if (delta?.tool_calls) {
          for (const tc of delta.tool_calls) streamedOutputChars += String(tc?.function?.arguments || '').length;
          accumulateToolCallDeltas(toolCallsAccumulator, delta.tool_calls);
          sawToolCallDelta = true;
        }

        // --- Finish reason ---
        if (choice.finish_reason) {
          finishReason = choice.finish_reason;
        }

        // --- Usage (some providers send per-chunk) ---
        if (chunk.usage) {
          usage = accumulateUsage(usage, chunk.usage);
          addServedUsage(usageByModel, chunk, model);
        }
      }
    } catch (err) {
      // A user stop / timeout aborts the signal with a custom { code } reason,
      // so err.name isn't 'AbortError' — check the signal so a cancelled build
      // ends as 'aborted' (terminal) instead of falling through to 'error',
      // which would let the build continue into the QA/repair phase.
      if (signal?.aborted || err.name === 'AbortError') {
        if (!usage && receivedChunk) yield cutOffUsageEvent();
        yield { type: AgentEvent.DONE, reason: 'aborted' };
        return;
      }
      streamError = err;
    }

    // --- Handle stream errors ---
    if (streamError) {
      if (!usage && receivedChunk) yield cutOffUsageEvent();
      // Reactive compaction: if context is too large, compact and retry once
      const isContextError = streamError.statusCode === 400
        && (streamError.message?.includes('too long')
          || streamError.message?.includes('too large')
          || streamError.message?.includes('maximum context')
          || streamError.message?.includes('token'));

      if (isContextError && !conversation._reactiveCompactAttempted) {
        conversation._reactiveCompactAttempted = true;
        log.warn('Context too large, attempting reactive compaction', {
          turn,
          estimatedTokens: conversation.estimateTotalTokens(),
        });

        try {
          transitionPhase(session, BuildPhase.COMPACTION, 'reactive-compact');
          const compactionUsage = new Map();
          const compacted = await conversation.compact(async ({ messages: msgs }) => {
            return await plainLLMCall(provider, model, msgs, signal, compactionUsage, session?.sessionId);
          });
          transitionPhase(session, BuildPhase.TURN, 'reactive-compact-done');
          for (const [servedModel, compactUsage] of compactionUsage) {
            yield { type: AgentEvent.USAGE, usage: compactUsage, turn, model: servedModel, phase: 'compaction' };
          }

          if (compacted) {
            yield { type: AgentEvent.COMPACTED, stats: conversation.getStats() };
            log.info('Reactive compaction succeeded, retrying', {
              newTokens: conversation.estimateTotalTokens(),
            });
            continue; // Retry the turn with compacted context
          }
        } catch (compactErr) {
          log.error('Reactive compaction failed', { error: compactErr.message });
        }
      }

      log.error('LLM stream error', { turn, error: streamError.message });
      yield {
        type: AgentEvent.ERROR,
        error: streamError.message,
        fatal: true,
        cause: streamError,
        provider,
        model,
        turn,
        statusCode: streamError.statusCode,
        contextError: isContextError,
      };
      yield { type: AgentEvent.DONE, reason: 'error', error: streamError.message };
      return;
    }

    // The stream succeeded, so a later overflow may compact reactively again.
    conversation._reactiveCompactAttempted = false;

    // --- Record usage ---
    if (usage) {
      conversation.recordUsage(usage);
      for (const [servedModel, servedUsage] of usageByModel) {
        yield { type: AgentEvent.USAGE, usage: servedUsage, turn, model: servedModel };
      }
    } else if (receivedChunk && (stuckThinkingAborted || signal?.aborted)) {
      // Cut off (stream guard or abort) before the provider sent usage.
      yield cutOffUsageEvent();
    }

    // --- Max-output-tokens recovery ladder (see ESCALATED_MAX_TOKENS) ---
    // A `length` finish means the model ran out of OUTPUT budget mid-response.
    // We never want that to silently truncate a write_file or a closing turn,
    // so we escalate the cap and retry, then ask the model to resume in
    // smaller pieces, before ever surfacing a partial result.
    if (finishReason === 'length' && !signal?.aborted) {
      const hasPartialToolCalls = toolCallsAccumulator.some((tc) => tc !== null);

      // Stage 1: escalate the cap once and silently retry the same turn.
      // The partial (truncated) output is discarded — the larger budget lets
      // the model emit the whole response cleanly. The cap then sticks for
      // the rest of the run, since a build that truncated once tends to again.
      if (!outputCapEscalated) {
        outputCapEscalated = true;
        maxOutputTokensOverride = ESCALATED_MAX_TOKENS;
        log.warn('Output token cap hit — escalating cap and retrying turn', {
          turn,
          model,
          escalatedTo: ESCALATED_MAX_TOKENS,
        });
        yield {
          type: AgentEvent.WARNING,
          kind: 'max_output_tokens_escalate',
          turn,
          escalatedTo: ESCALATED_MAX_TOKENS,
          message: 'Response hit the output limit — retrying with a larger budget.',
        };
        continue;
      }

      // Stage 2: even the escalated cap overran. Resume across turns, telling
      // the model to split the remaining work into smaller writes. Preserve
      // any clean partial *text* so it continues mid-thought — but never
      // commit truncated tool_calls (incomplete JSON args would orphan
      // tool_call ids and break the next request).
      if (maxTokensRecoveryCount < MAX_OUTPUT_TOKENS_RECOVERY_LIMIT) {
        maxTokensRecoveryCount++;
        if (!hasPartialToolCalls && visibleContent.trim()) {
          const partial = { role: 'assistant', content: visibleContent.trim() };
          conversation.addMessage(partial);
          yield { type: AgentEvent.ASSISTANT_MESSAGE, message: partial, turn };
        }
        conversation.addMessage({
          role: 'user',
          content:
            '<system-reminder>\nOutput token limit hit. Resume directly — no apology, no recap. '
            + 'Pick up exactly where you were cut off. Break the remaining work into smaller pieces: '
            + 'write large files as several smaller write_file/edit_file calls rather than one big call.\n</system-reminder>',
        });
        log.warn('Output token cap hit at escalated budget — injecting recovery directive', {
          turn,
          model,
          attempt: maxTokensRecoveryCount,
          limit: MAX_OUTPUT_TOKENS_RECOVERY_LIMIT,
        });
        yield {
          type: AgentEvent.WARNING,
          kind: 'max_output_tokens_recovery',
          turn,
          attempt: maxTokensRecoveryCount,
          message: 'Output still hit the limit — asking the model to continue in smaller pieces.',
        };
        continue;
      }

      // Stage 3: recovery exhausted — fall through to normal handling so the
      // turn ends with whatever was produced. A surfaced partial beats an
      // infinite escalation loop.
      log.error('Output token recovery exhausted — proceeding with partial turn', {
        turn,
        model,
        attempts: maxTokensRecoveryCount,
      });
    } else if (finishReason && finishReason !== 'length') {
      // Clean turn — reset the per-episode recovery budget so a later,
      // unrelated truncation gets a fresh set of recovery attempts.
      maxTokensRecoveryCount = 0;
    }

    // --- Build and record assistant message ---
    // Strip <think>...</think> blocks from content before committing to
    // history. Reasoning models (MiniMax M2.7 on SGLang without a reasoning
    // parser) inline their chain-of-thought in the `content` field, and when
    // that content gets replayed on the next turn the model treats it as
    // "I'm in thinking mode" and never commits to tool_calls — observed as
    // an infinite thinking loop until the idle timeout fires. Keeping
    // thinkingContent separate for the UI stream is already handled via
    // AgentEvent.THINKING_DELTA; only the history payload is sanitized.
    // When we cut the stream mid-thinking via the no-tool-call deadline,
    // a closing </think> never arrives — drop the whole partial body so
    // the next turn doesn't see a half-open block and resume reasoning.
    const THINK_TAG_RE = /<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/g;
    const sanitizedContent = (stuckThinkingAborted || !assistantContent)
      ? null
      : (assistantContent.replace(THINK_TAG_RE, '').trim() || null);
    const hasToolCalls = toolCallsAccumulator.some(tc => tc !== null);
    const assistantMessage = {
      role: 'assistant',
      content: sanitizedContent,
    };
    if (hasToolCalls) {
      assistantMessage.tool_calls = toolCallsAccumulator.filter(tc => tc !== null);
    }
    // Round-trip reasoning_content into the next turn. Required by the
    // codebase-minimax inference server for proper agentic chain-of-thought
    // across tool turns — dropping this field breaks multi-step loops on
    // that provider (their report explicitly calls this out). Other
    // OpenAI-compat providers ignore unknown fields, so attaching it
    // unconditionally is safe. Only set when we actually have thinking
    // captured, to keep payloads tight for non-reasoning models.
    if (thinkingContent && !stuckThinkingAborted) {
      assistantMessage.reasoning_content = thinkingContent;
    }

    // A watchdog-severed turn can leave neither content nor tool calls.
    // Committing {role:'assistant', content:null} poisons the history —
    // Anthropic-family providers map it to an empty text block and 400 on the
    // next request, converting a salvageable turn into a hard failure
    // (audit A4). Two consecutive user messages are valid on every provider,
    // so skip the commit entirely.
    if (sanitizedContent !== null || hasToolCalls) {
      conversation.addMessage(assistantMessage);
      yield { type: AgentEvent.ASSISTANT_MESSAGE, message: assistantMessage, turn };
    }

    // --- Required-tool reminder (bounded repairs only) ---
    // A repair that must perform a named write may not exit on a text-only
    // turn before that write succeeds. Bounded (audit A6): this nudge used to
    // loop unsupervised for the full turn budget — 250 full-context model
    // calls on a model that never emits the required tool. Give up after a
    // handful and report an honest terminal reason instead.
    if (!hasToolCalls && requiredToolUntilSuccess && !requiredToolSucceeded && !signal?.aborted) {
      requiredToolNudges += 1;
      if (requiredToolNudges > REQUIRED_TOOL_NUDGE_LIMIT) {
        yield {
          type: AgentEvent.DONE,
          reason: 'required_tool_unsatisfied',
          finalMessage: visibleContent || assistantContent,
          turns: turn + 1,
          stats: conversation.getStats(),
        };
        return;
      }
      conversation.addMessage({
        role: 'user',
        content: `<system-reminder>\nThe required ${requiredToolUntilSuccess} call did not occur. Call ${requiredToolUntilSuccess} now; do not explain or continue thinking.\n</system-reminder>`,
      });
      yield {
        type: AgentEvent.GOVERNOR_NUDGE,
        turn,
        reason: 'required-tool-missing',
        nudgeCount: requiredToolNudges,
      };
      continue;
    }

    // --- Execute tool calls ---
    // Repetition and error-spiral detection moved into the governor's loop
    // guards (agent/governor.js), which see this turn's calls and results in
    // the single consult below.
    const toolCalls = hasToolCalls ? assistantMessage.tool_calls : [];
    let toolResults = [];
    if (hasToolCalls) {
      yield { type: AgentEvent.TOOL_CALLS_START, calls: toolCalls.map(summarizeToolCall) };

      toolResults = await withActivityHeartbeat(onActivity, () => executeToolCalls(toolCalls, turnToolHandlers, signal, function*(_event) {
        // Yield events from within the tool execution
        // This is a workaround since we can't yield from a nested function
      }, beforeToolCall, afterToolCall));
    }

    // Yield individual tool events and record results
    // Aggregate per-turn result budget. Individual results are already capped
    // by toolHandlers (~30K chars with disk persist), but a turn with many
    // tools could still land hundreds of KB in context at once. Once the
    // turn's aggregate crosses the budget, later results keep only a head —
    // the model is told what was dropped and can re-run narrower queries.
    // (Mirrors Claude Code's per-message tool-result budget.)
    let turnResultChars = 0;
    for (const result of toolResults) {
      // Emit execution event
      yield {
        type: AgentEvent.TOOL_EXECUTING,
        name: result.name,
        callId: result.tool_call_id,
      };

      yield {
        type: AgentEvent.TOOL_RESULT,
        name: result.name,
        callId: result.tool_call_id,
        output: result.output.slice(0, 500), // Preview for events
        success: !isToolFailure(result.output),
        elapsed: result.elapsed,
      };

      // Secret-sanitize tool output before it enters context (audit B5):
      // `cat .env` / `printenv` inside the user's own project is legitimate,
      // but the values flowed raw into the conversation, CONVERSATION.md,
      // and Convex. High-confidence patterns only (<1ms), same sanitizer the
      // user-prompt boundary already uses.
      const sanitizedResult = sanitizeSecrets(result.output);
      if (sanitizedResult.redacted) {
        log.info('Redacted secret material from tool result', {
          tool: result.name,
          count: sanitizedResult.count,
          types: sanitizedResult.types,
        });
      }
      let contentForConversation = sanitizedResult.text;
      if (
        turnResultChars > TURN_TOOL_RESULT_BUDGET_CHARS
        && contentForConversation.length > TURN_BUDGET_TRUNCATED_HEAD_CHARS
      ) {
        const omitted = contentForConversation.length - TURN_BUDGET_TRUNCATED_HEAD_CHARS;
        contentForConversation =
          `${contentForConversation.slice(0, TURN_BUDGET_TRUNCATED_HEAD_CHARS)}\n`
          + `[truncated: this turn's combined tool output exceeded the context budget — `
          + `${omitted} more chars omitted. Re-run this tool alone or with a narrower query if you need the rest.]`;
        log.info('Turn tool-result budget exceeded — truncating result', {
          tool: result.name,
          originalChars: result.output.length,
          turnResultChars,
        });
      }
      turnResultChars += contentForConversation.length;

      // Add tool result to conversation. `_toolName` lets microcompact
      // classify the result without re-deriving it from assistant tool_calls;
      // the underscore prefix means the provider sanitizer strips it before
      // the wire, so spec-strict providers never see a nonstandard field.
      conversation.addMessage({
        role: 'tool',
        tool_call_id: result.tool_call_id,
        _toolName: result.name,
        content: contentForConversation,
      });

      if (
        requiredToolUntilSuccess
        && result.name === requiredToolUntilSuccess
        && !isToolFailure(result.output)
      ) {
        requiredToolSucceeded = true;
      }
    }

    if (hasToolCalls) {
      yield { type: AgentEvent.TOOL_CALLS_DONE, count: toolResults.length };
    }

    // --- PostEdit hook ---
    // Fires once per successful edit-class tool call (edit_file /
    // multi_edit / write_file), with completed-turn batch metadata so
    // expensive consumers can defer work until the final edit. Returned strings are appended to the
    // conversation as system reminders for the next turn — the seam
    // for diagnostics injection (run tsc/eslint after edits, feed the
    // top errors back). Hook errors are caught and logged so a bad
    // diagnostics consumer never breaks the build loop.
    if (hasToolCalls && typeof postEdit === 'function') {
      const reminders = await collectPostEditReminders({
        toolCalls,
        toolResults,
        session,
        postEdit,
      });
      for (const reminder of reminders) {
        conversation.addMessage({
          role: 'user',
          content: `<system-reminder>\n${reminder}\n</system-reminder>`,
        });
        yield {
          type: AgentEvent.STEERING_MESSAGES,
          turn,
          count: 1,
          source: 'post-edit',
          kinds: postEditReminderKinds(reminder),
          chars: reminder.length,
        };
      }
    }

    // --- The one governor consult per turn ---
    // The governor sees the turn whole — text, tool calls, tool results — and
    // owns every "what now?" decision: the loop guards (identical-call
    // repetition, tool-error spirals), stall nudges, caps, budgets and
    // completion. See agent/governor.js for the rules and their order. A
    // caller that supplies no governor gets one running its loop guards only.
    const decision = turnGovernor.onTurnEnd({
      turn,
      assistantContent: visibleContent || assistantContent,
      toolCalls,
      toolResults,
      finishReason,
      thinkingChars: thinkingContent.length,
    });
    const elapsed = ((Date.now() - turnStart) / 1000).toFixed(1);
    // A stream the watchdog severed is not a completion, whatever the
    // governor concluded from its partial text (audit A4).
    const severed = stuckThinkingAborted && !hasToolCalls;

    if (decision.action === 'stop') {
      log.warn('Governor stopped the loop', {
        turn,
        elapsed: elapsed + 's',
        reason: decision.reason,
        hadToolCalls: hasToolCalls,
        detail: decision.detail ?? null,
      });
      yield {
        type: AgentEvent.GOVERNOR_STOP,
        turn,
        reason: decision.reason,
        nudgeCount: decision.nudgeCount,
        detail: decision.detail,
      };
      yield {
        type: AgentEvent.DONE,
        reason: `governor_${decision.reason}`,
        finalMessage: visibleContent || assistantContent,
        thinking: thinkingContent || null,
        turns: turn + 1,
        stats: conversation.getStats(),
      };
      return;
    }

    if (decision.action === 'complete' && !severed) {
      yield {
        type: AgentEvent.DONE,
        reason: 'complete',
        completionReason: decision.reason,
        finalMessage: visibleContent || assistantContent
          || (decision.reason === 'scaffold-check-passed' ? 'Scaffold check passed.' : ''),
        thinking: thinkingContent || null,
        turns: turn + 1,
        stats: conversation.getStats(),
      };
      return;
    }

    if (decision.action === 'continue') {
      conversation.addMessage(buildNudgeMessage(decision));
      yield {
        type: AgentEvent.GOVERNOR_NUDGE,
        turn,
        reason: decision.reason,
        nudgeCount: decision.nudgeCount,
      };
      // The model sees the nudge on its next turn, alongside any tool results.
      continue;
    }

    if (hasToolCalls) {
      log.debug('Turn complete, continuing loop', {
        turn,
        toolCallCount: toolResults.length,
        elapsed: elapsed + 's',
      });
      // Loop continues — model will see tool results in next turn
      continue;
    }

    // --- A text turn with nothing to steer ends the run ---
    if (severed) {
      log.warn('Agent turn cut off: model never committed to a tool call', {
        turn,
        elapsed: elapsed + 's',
        model,
      });
      yield {
        type: AgentEvent.WARNING,
        kind: 'no_tool_call_deadline',
        turn,
        message: 'Model spent too long thinking without a tool call — re-prompting.',
      };
    } else {
      log.info('Agent turn complete (text response)', {
        turn,
        elapsed: elapsed + 's',
        hasThinking: thinkingContent.length > 0,
        governorAction: decision.action,
        governorReason: decision.reason ?? null,
      });
    }
    yield {
      type: AgentEvent.DONE,
      // 'complete' is the one reason billing trusts blindly (CLEAN_DONE_REASONS).
      // A force-killed turn is 'stuck_thinking' and routes through the salvage
      // rule, which demands explicit buildSuccess before charging (audit A4).
      reason: severed ? 'stuck_thinking' : 'complete',
      finalMessage: visibleContent || assistantContent,
      thinking: thinkingContent || null,
      turns: turn + 1,
      stats: conversation.getStats(),
    };
    return;
  }

  // Reached max turns
  log.warn('Agent reached max turns', { maxTurns });
  yield {
    type: AgentEvent.ERROR,
    error: `Reached maximum turn limit (${maxTurns}). The task may be too complex for a single run.`,
    fatal: false,
  };
  yield { type: AgentEvent.DONE, reason: 'max_turns', turns: maxTurns, stats: conversation.getStats() };
}

/**
 * Narrow a handler map to the tools advertised to the model. Handler maps
 * are built wide (createToolHandlers returns every tool), so execution must
 * be gated on the advertised definitions, not on handler presence.
 */
export function advertisedToolHandlers(toolHandlers, tools) {
  const names = new Set((Array.isArray(tools) ? tools : [])
    .map((tool) => tool?.function?.name || tool?.name)
    .filter((name) => typeof name === 'string'));
  const allowed = Object.create(null);
  for (const name of names) {
    if (typeof toolHandlers?.[name] === 'function') allowed[name] = toolHandlers[name];
  }
  return allowed;
}

/**
 * Execute tool calls with parallel/serial handling.
 *
 * Read-only tools run in parallel. Mutating tools run sequentially.
 * This mirrors Codex's RwLock pattern from parallel.rs.
 *
 * @param {Array} toolCalls - Tool call objects from the assistant message
 * @param {object} toolHandlers - Map of tool name → handler function
 * @param {AbortSignal} [signal] - Cancellation signal
 * @returns {Promise<Array>} Results array
 */
async function executeToolCalls(toolCalls, toolHandlers, signal, _yieldEvent, beforeToolCall, afterToolCall) {
  // Some open models emit the exact same tool call multiple times in one
  // assistant turn. Executing duplicate writes/edits causes needless churn and
  // can make a good build run until the global timeout. Keep every tool-call ID
  // in the protocol history, but execute each unique operation only once.
  const uniqueToolCalls = [];
  const canonicalIdByCallId = new Map();
  const canonicalByFingerprint = new Map();

  for (const tc of toolCalls) {
    const callFingerprint = toolCallFingerprint(tc);
    const canonical = canonicalByFingerprint.get(callFingerprint);
    if (canonical) {
      canonicalIdByCallId.set(tc.id, canonical.id);
    } else {
      canonicalByFingerprint.set(callFingerprint, tc);
      canonicalIdByCallId.set(tc.id, tc.id);
      uniqueToolCalls.push(tc);
    }
  }

  if (uniqueToolCalls.length !== toolCalls.length) {
    log.info('Skipped duplicate tool calls in one assistant turn', {
      total: toolCalls.length,
      unique: uniqueToolCalls.length,
    });
  }

  // Separate into parallel-safe and serial groups
  const parallel = [];
  const serial = [];

  for (const tc of uniqueToolCalls) {
    if (PARALLEL_SAFE_TOOLS.has(tc.function.name)) {
      parallel.push(tc);
    } else {
      serial.push(tc);
    }
  }

  const results = [];

  // Run parallel-safe tools concurrently, capped so a big batch of web_read /
  // dispatch_agent calls can't stampede the host (local file reads are cheap,
  // but the safe set includes network + subagent tools). Same ceiling Claude
  // Code uses for its concurrent read-only batches.
  if (parallel.length > 0) {
    const MAX_PARALLEL_TOOLS = 8;
    const parallelResults = new Array(parallel.length);
    let next = 0;
    const worker = async () => {
      while (next < parallel.length) {
        const i = next++;
        parallelResults[i] = await executeSingleTool(
          parallel[i], toolHandlers, signal, beforeToolCall, afterToolCall,
        );
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(MAX_PARALLEL_TOOLS, parallel.length) }, worker),
    );
    results.push(...parallelResults);
  }

  // Run serial tools one at a time
  for (const tc of serial) {
    if (signal?.aborted) {
      results.push({
        tool_call_id: tc.id,
        name: tc.function.name,
        output: 'Aborted by user',
        elapsed: 0,
      });
      continue;
    }
    const result = await executeSingleTool(tc, toolHandlers, signal, beforeToolCall, afterToolCall);
    results.push(result);
  }

  const resultById = new Map(results.map((result) => [result.tool_call_id, result]));
  return toolCalls.map((tc) => {
    const canonicalId = canonicalIdByCallId.get(tc.id);
    const result = resultById.get(canonicalId);
    if (!result || canonicalId === tc.id) return result;

    const failed = result.output.startsWith('Error:');
    return {
      ...result,
      tool_call_id: tc.id,
      elapsed: 0,
      output: failed
        ? `Error: Duplicate ${result.name} call skipped; identical call ${canonicalId} failed: ${result.output.slice(6).trim()}`
        : `Duplicate ${result.name} call skipped; identical call ${canonicalId} already completed. ${result.output}`,
    };
  });
}

function stableToolArgumentValue(value) {
  if (Array.isArray(value)) return value.map((item) => stableToolArgumentValue(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableToolArgumentValue(value[key])]),
    );
  }
  return value;
}

function toolCallFingerprint(toolCall) {
  const name = toolCall.function?.name || '';
  const rawArguments = toolCall.function?.arguments || '{}';
  try {
    const parsed = sanitizeToolArgumentArtifacts(JSON.parse(rawArguments));
    return `${name}:${JSON.stringify(stableToolArgumentValue(parsed))}`;
  } catch {
    return `${name}:invalid:${rawArguments}`;
  }
}

/**
 * Execute a single tool call with validation and error handling.
 *
 * IMPROVEMENT over Codex: We validate JSON arguments before calling the
 * handler. If the model sends malformed JSON (common with smaller models),
 * we return a helpful error message so the model can retry with valid args.
 *
 * @param {object} toolCall - Single tool call object
 * @param {object} toolHandlers - Map of tool name → handler function
 * @param {AbortSignal} [signal]
 * @returns {Promise<object>} Result with tool_call_id, name, output, elapsed
 */
export function sanitizeToolArgumentArtifacts(value) {
  if (typeof value === 'string') {
    return value.replace(/(?:\r?\n)?(?:<\/parameter>\s*)+$/g, '');
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeToolArgumentArtifacts(item));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitizeToolArgumentArtifacts(item)]),
    );
  }
  return value;
}

async function executeSingleTool(toolCall, toolHandlers, signal, beforeToolCall, afterToolCall) {
  const { id, function: fn } = toolCall;
  const name = fn.name;
  const started = Date.now();

  // Check if handler exists (the map is already narrowed to advertised tools)
  const handler = Object.hasOwn(toolHandlers, name) ? toolHandlers[name] : undefined;
  if (typeof handler !== 'function') {
    return applyAfterToolCall(afterToolCall, {
      id,
      name,
      args: {},
      started,
      toolCall,
    }, {
      tool_call_id: id,
      name,
      output: `Error: Unknown tool "${name}" — it is not available in this turn. Available tools: ${Object.keys(toolHandlers).join(', ')}`,
      elapsed: 0,
    });
  }

  // Parse and validate arguments
  let args;
  try {
    args = sanitizeToolArgumentArtifacts(fn.arguments ? JSON.parse(fn.arguments) : {});
  } catch (parseErr) {
    log.warn('Tool call JSON parse error', { name, arguments: fn.arguments?.slice(0, 200) });
    return applyAfterToolCall(afterToolCall, {
      id,
      name,
      args: {},
      started,
      toolCall,
    }, {
      tool_call_id: id,
      name,
      output: `Error: Invalid JSON in tool arguments. Parse error: ${parseErr.message}\nReceived: ${fn.arguments?.slice(0, 500)}`,
      elapsed: 0,
    });
  }

  // beforeToolCall hook — userland policy can refuse a tool call with a
  // structured message. Used for scaffold-aware command guards (e.g.,
  // block `npm run build` for nextjs scaffolds where it collides with
  // the running `next dev`). Hook must be cheap and synchronous-or-fast;
  // it runs inside parallel tool execution paths.
  if (typeof beforeToolCall === 'function') {
    try {
      const decision = await beforeToolCall({ name, args });
      if (decision && decision.allow === false) {
        log.info('Tool call refused by beforeToolCall hook', { name, reason: decision.reason });
        return applyAfterToolCall(afterToolCall, {
          id,
          name,
          args,
          started,
          toolCall,
        }, {
          tool_call_id: id,
          name,
          output: decision.message || `Tool refused by policy.`,
          elapsed: ((Date.now() - started) / 1000).toFixed(1),
        });
      }
    } catch (hookErr) {
      // FAIL CLOSED when the policy hook throws on a destructive shell command
      // — a guard bug shouldn't let `rm`/`mv`/`truncate` slip past. Other tools
      // and non-destructive shell commands still proceed.
      if (name === 'shell' && isPotentiallyDestructiveCommand(args?.command)) {
        log.error('beforeToolCall hook threw on a destructive shell command — refusing (fail-closed)', {
          name,
          error: hookErr.message,
        });
        return applyAfterToolCall(afterToolCall, {
          id,
          name,
          args,
          started,
          toolCall,
        }, {
          tool_call_id: id,
          name,
          output: `Error: command refused — the safety guard errored on a potentially destructive command (${hookErr.message}). Avoid rm/mv/truncate; use edit_file or write_file instead.`,
          elapsed: ((Date.now() - started) / 1000).toFixed(1),
        });
      }
      log.warn('beforeToolCall hook threw — allowing non-destructive tool call', { name, error: hookErr.message });
    }
  }

  // Execute handler
  try {
    log.debug('Executing tool', { name, args: summarizeArgs(args) });
    const output = await handler(args, signal);
    const elapsed = ((Date.now() - started) / 1000).toFixed(1);

    log.debug('Tool completed', { name, elapsed: elapsed + 's', outputLength: output.length });
    return applyAfterToolCall(afterToolCall, {
      id,
      name,
      args,
      started,
      toolCall,
    }, {
      tool_call_id: id,
      name,
      output: typeof output === 'string' ? output : JSON.stringify(output),
      elapsed: parseFloat(elapsed),
    });

  } catch (err) {
    const elapsed = ((Date.now() - started) / 1000).toFixed(1);

    if (err.name === 'AbortError') {
      return applyAfterToolCall(afterToolCall, {
        id,
        name,
        args,
        started,
        toolCall,
      }, {
        tool_call_id: id,
        name,
        output: `Aborted by user after ${elapsed}s`,
        elapsed: parseFloat(elapsed),
      });
    }

    log.error('Tool execution error', { name, error: err.message, elapsed: elapsed + 's' });
    captureError(err, {
      tool_name: name,
      elapsed_seconds: parseFloat(elapsed),
    });
    return applyAfterToolCall(afterToolCall, {
      id,
      name,
      args,
      started,
      toolCall,
    }, {
      tool_call_id: id,
      name,
      output: `Error executing ${name}: ${err.message}`,
      elapsed: parseFloat(elapsed),
    });
  }
}

/** Tool names whose successful completion fires the postEdit hook. */
const EDIT_CLASS_TOOLS = new Set(['edit_file', 'multi_edit', 'write_file']);

/**
 * Run the postEdit hook once per successful edit-class tool call in
 * `toolResults`, in order, and collect any non-empty string returns
 * for injection as system reminders. Every call receives the paths and
 * position of the complete successful edit batch for this assistant turn.
 *
 * Edit-class tools are edit_file / multi_edit / write_file. Failed
 * tool calls (output starts with 'Error:') skip the hook so the
 * model isn't told about diagnostics for an edit that didn't land.
 *
 * `editBatch` describes all successful edits in the assistant turn so expensive
 * consumers can inspect the completed batch once instead of every intermediate
 * file state. Hook errors are caught and logged — a misbehaving diagnostics
 * consumer must never break the build loop.
 *
 * @returns {Promise<string[]>} Reminders to inject, in tool-call order.
 */
async function collectPostEditReminders({ toolCalls, toolResults, session, postEdit }) {
  const reminders = [];
  const callsById = new Map(toolCalls.map((tc) => [tc.id, tc]));
  const successfulEdits = [];

  for (const result of toolResults) {
    const name = result.name;
    if (!EDIT_CLASS_TOOLS.has(name)) continue;
    if (typeof result.output === 'string' && result.output.startsWith('Error:')) continue;

    const call = callsById.get(result.tool_call_id);
    let parsedArgs = {};
    try {
      parsedArgs = call?.function?.arguments
        ? (typeof call.function.arguments === 'string'
            ? JSON.parse(call.function.arguments)
            : call.function.arguments)
        : {};
    } catch {
      parsedArgs = {};
    }
    const paths = extractEditPaths(name, parsedArgs);
    successfulEdits.push({ result, name, paths });
  }

  const batchPaths = [...new Set(successfulEdits.flatMap((edit) => edit.paths))];

  for (const [index, edit] of successfulEdits.entries()) {
    const { result, name, paths } = edit;

    try {
      const reminder = await postEdit({
        tool: name,
        paths,
        success: true,
        session,
        output: result.output,
        editBatch: {
          index,
          count: successfulEdits.length,
          paths: batchPaths,
          isLast: index === successfulEdits.length - 1,
        },
      });
      if (typeof reminder === 'string' && reminder.trim() !== '') {
        reminders.push(reminder.trim());
      }
    } catch (hookErr) {
      log.warn('postEdit hook threw — skipping diagnostics injection for this call', {
        name,
        error: hookErr.message,
      });
    }
  }
  return reminders;
}

/**
 * Pull file paths out of an edit-class tool's parsed arguments. Each
 * tool shape is slightly different — write_file/edit_file use `path`,
 * multi_edit nests an `edits` array each with its own `path`.
 */
function extractEditPaths(toolName, args) {
  if (!args || typeof args !== 'object') return [];
  if (toolName === 'multi_edit' && Array.isArray(args.edits)) {
    const set = new Set();
    for (const e of args.edits) {
      if (e && typeof e.path === 'string') set.add(e.path);
    }
    return [...set];
  }
  if (typeof args.path === 'string') return [args.path];
  return [];
}

async function applyAfterToolCall(afterToolCall, context, result) {
  if (typeof afterToolCall !== 'function') return result;

  try {
    const decision = await afterToolCall({
      id: context.id,
      name: context.name,
      args: context.args,
      toolCall: context.toolCall,
      result,
      elapsedMs: Date.now() - context.started,
    });

    if (decision?.result && typeof decision.result === 'object') {
      const next = { ...result, ...decision.result };
      const output = next.output === undefined
        ? result.output
        : typeof next.output === 'string' ? next.output : JSON.stringify(next.output);
      return {
        ...next,
        output,
      };
    }
    if (typeof decision?.output === 'string') {
      return { ...result, output: decision.output };
    }
  } catch (hookErr) {
    log.warn('afterToolCall hook threw — preserving original tool result', {
      name: context.name,
      error: hookErr.message,
    });
  }

  return result;
}

/**
 * Make a plain (non-streaming) LLM call for compaction/summarization.
 *
 * @param {object} provider - Provider client
 * @param {string} model - Model ID
 * @param {Array} messages - Messages array
 * @param {AbortSignal} [signal]
 * @param {Map<string, object>} [usageSink] - receives the call's provider
 *   usage per served model; the caller emits it so compaction is billed.
 * @returns {Promise<string>} The assistant's response text
 */
async function plainLLMCall(provider, model, messages, signal, usageSink = null, sessionId) {
  let result = '';

  // Use the streaming API but collect the full response
  const stream = provider.streamChat({
    model,
    sessionId,
    messages,
    tools: [], // No tools for summarization
    signal,
    temperature: 0.3, // Lower temperature for consistent summaries
  });

  for await (const chunk of stream) {
    if (chunk?.usage && usageSink) addServedUsage(usageSink, chunk, model);
    if (isTurnResetChunk(chunk)) {
      result = '';
      continue;
    }
    const content = chunk.choices?.[0]?.delta?.content;
    if (content) result += content;
  }

  return result;
}

/**
 * Create a safe summary of a tool call for logging/events.
 * Parses arguments into an object so key fields (path, command) survive
 * even when large content fields are truncated for logging.
 */
function summarizeToolCall(tc) {
  let args = {};
  try {
    args = sanitizeToolArgumentArtifacts(JSON.parse(tc.function.arguments || '{}'));
  } catch { /* ignore */ }
  return {
    id: tc.id,
    name: tc.function.name,
    args,  // parsed object — nativeStreamProcessor needs .path intact
  };
}

/**
 * Summarize tool arguments for debug logging.
 */
function summarizeArgs(args) {
  const summary = {};
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string' && value.length > 100) {
      summary[key] = value.slice(0, 100) + '...';
    } else {
      summary[key] = value;
    }
  }
  return summary;
}
