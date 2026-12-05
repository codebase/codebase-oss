/**
 * Build Event Processor
 *
 * Consumes events from the native agentLoop() async generator and translates
 * them to WebSocket messages, file tracking, conversation persistence, and
 * per-build cost tracking.
 *
 * Extracted from nativeStreamProcessor.js — this file owns only the event
 * → side-effect mapping. Build orchestration, validation, and repair live
 * elsewhere.
 */
import { AgentEvent } from './agentLoop.js';
import { appendToConversationFile, writeConversationFile, archiveConversation } from './conversationFile.js';
import { readMetadata, writeMetadata } from '../lib/metadata.js';
import { getContextWindow, resolveModel } from '../providers/registry.js';
import { estimateKeyCredits, keyBudgetForLiveCheck, noteKeyBuildEstimate } from '../lib/apiKeyBudget.js';
import { billableInputTokens, buildTokenSegments, estimateBuildTokenCost, normalizeUsage, recordBuildUsage } from './build/buildTokenLedger.js';
import { quoteBuildCredits } from '../services/creditService.js';
import { createLogger } from '../lib/logger.js';
import { captureError } from '../lib/sentry.js';
import { env } from '../lib/env.js';
import {
  detectNewFiles,
  normalizePath,
  trackFileFromDisk,
  describeCommand,
  readFileContentForWs,
} from './buildHelpers.js';
import { StreamingMessageParser } from './structuredParser.js';
import { scan as sastScan } from '../services/sastScanner.js';
import { maybeCheckpoint, getGlobalCheckpointStore } from './sessionCheckpoint.js';
import { steeringProgress } from './steeringSources.js';
import { createStaticContentAnnouncer } from './nativeStream/staticContentSignal.js';
import { buildRunFor } from './buildRun.js';
import { setAbortCause } from './nativeStream/abortCause.js';

const log = createLogger('BuildEventProcessor');

/**
 * Translate a governor event into a one-line plain-language message
 * the build pane shows the user. Kept short and honest — the governor
 * is the platform's voice, not the model's.
 */
function governorMessageForUser(event) {
  const kind = event.kind || (event.type === 'governor_nudge' ? 'nudge' : 'stop');
  const reason = event.reason;
  if (kind === 'nudge') {
    if (reason === 'text-only') {
      return 'Steering the model back to tool calls.';
    }
    if (reason === 'no-progress') {
      return 'Nudging the model to start writing files.';
    }
    if (reason === 'stopped-early') {
      return 'Continuing — picking up the next pending task.';
    }
    return 'Steering the model.';
  }
  if (kind === 'stop') {
    if (reason === 'repeated-output') {
      return 'Stopping — the model was repeating itself across turns.';
    }
    if (reason === 'too-many-nudges') {
      return "Stopping — the model couldn't commit to a tool call after several nudges.";
    }
    if (reason === 'repeat-file-touch') {
      const p = event.detail?.path;
      const n = event.detail?.count;
      return p
        ? `Stopping — the model rewrote ${p} ${n}× without making forward progress.`
        : 'Stopping — the model rewrote the same file too many times.';
    }
    if (reason === 'stuck-repetition') {
      return 'Stopping — the model kept issuing the same tool call without converging.';
    }
    if (reason === 'tool-error-spiral') {
      return 'Stopping — the model kept retrying tool calls that fail.';
    }
    return 'Stopping the build.';
  }
  return 'Build governor took an action.';
}

// Per-build budget cap — aborts runaway builds before they drain credits.
// Override with env BUILD_COST_CAP_USD for one-off experiments.
const MAX_BUILD_COST_USD = env.BUILD_COST_CAP_USD ?? 3.50;

// A fallback provider is usually a pricier third party standing in for our
// in-house models. Spend on it gets its own, much smaller budget, counted
// from the moment the build switched. Override with BUILD_FALLBACK_COST_CAP_USD.
const MAX_FALLBACK_BUILD_COST_USD = env.BUILD_FALLBACK_COST_CAP_USD ?? 0.75;

/**
 * Snapshot the build's token totals when a provider fallback first shows up,
 * so the fallback budget only counts tokens the fallback provider served.
 * The baseline lives on the per-build routing receipt. `target` is the build
 * run, or the session it belongs to.
 */
export function noteFallbackTokenBaseline(target) {
  const run = buildRunFor(target);
  const receipt = run?.routingReceipt;
  if (!receipt?.providerFallback || receipt.fallbackTokenBaseline || !run.tokens) return;
  receipt.fallbackTokenBaseline = structuredClone(run.tokens);
}

/**
 * Which spend cap is exceeded, if any.
 *
 * `keyBudget` is what the API key that started this build still has for it:
 * the owner-set limit less settled spend and the key's other running builds
 * (lib/apiKeyBudget.js keyBudgetForLiveCheck); absent for browser builds.
 *
 * @param {{ totalCost: number, fallbackCost: number | null, keyBudget?: { budgetCredits: number | null, creditsRemaining: number | null } | null }} spend
 * @returns {null | { code: 'budget-exceeded' | 'key-budget-exhausted', message: string, limit: number, fallback: boolean }}
 */
export function buildBudgetBreach({ totalCost, fallbackCost, keyBudget = null }, {
  maxCost = MAX_BUILD_COST_USD,
  maxFallbackCost = MAX_FALLBACK_BUILD_COST_USD,
} = {}) {
  if (keyBudget?.creditsRemaining != null && estimateKeyCredits(totalCost) > keyBudget.creditsRemaining) {
    return {
      code: 'key-budget-exhausted',
      message: `Stopped: this API key reached the ${keyBudget.budgetCredits}-credit spending limit its account owner set. The files written so far are kept. The owner can raise the limit under Settings → API keys, then continue the build.`,
      limit: keyBudget.budgetCredits,
      fallback: false,
    };
  }
  if (fallbackCost != null && fallbackCost > maxFallbackCost) {
    return {
      code: 'budget-exceeded',
      message: `Stopped: our main AI provider was unavailable, and the backup provider reached its $${maxFallbackCost.toFixed(2)} spend limit for this build. The files written so far are kept. Say "continue" to pick up where it stopped.`,
      limit: maxFallbackCost,
      fallback: true,
    };
  }
  if (totalCost > maxCost) {
    return {
      code: 'budget-exceeded',
      message: `Build cost exceeded the $${maxCost.toFixed(2)} safety cap.`,
      limit: maxCost,
      fallback: false,
    };
  }
  return null;
}

/**
 * Process events from an agentLoop generator, translating them to WS messages.
 *
 * @param {AsyncGenerator} loop - agentLoop generator
 * @param {object} ctx - Context
 * @param {object} ctx.session
 * @param {object} [ctx.run] - The build run (agent/buildRun.js) this stream
 *   belongs to; owns the abort signal and the token accumulator.
 * @param {function} ctx.sendAll - Broadcast function
 * @param {Array} ctx.actionLog - Mutable action log for narration
 * @param {function} [ctx.onAction] - Called on tool execution events (resets idle timer)
 * @param {boolean} [ctx.emitTurnStartPlaceholder=true] - Emit the neutral
 *   first-turn label. Continuation loops that already announced validation or
 *   repair should disable it so they do not regress truthful progress.
 * @returns {Promise<{fileCount: number, doneEvent: object|null, lastAgentMessage: string}>}
 */
export async function processAgentEvents(loop, {
  session,
  run = buildRunFor(session),
  sendAll,
  actionLog,
  onAction,
  emitTurnStartPlaceholder = true,
  quoteCredits = quoteBuildCredits,
}) {
  let fileCount = 0;
  let lastAgentMessage = '';
  let cleanedEmittedLen = 0;
  let thinkingCharsForTurn = 0;
  let doneEvent = null;
  const pendingToolCalls = new Map(); // callId → { name, args }
  const emittedSecurityFindingKeys = new Set();
  // Static previews reload live; tell the workspace when the served root
  // first changes so it can show the app filling in (see staticContentSignal).
  const staticContent = createStaticContentAnnouncer({ session, sendAll, log });

  const emitSecurityFindingOnce = (finding) => {
    const key = [
      finding.severity,
      finding.rule,
      finding.file,
      finding.line,
      finding.message,
    ].join('\u0001');
    if (emittedSecurityFindingKeys.has(key)) return;
    emittedSecurityFindingKeys.add(key);
    const eventType = (finding.severity === 'critical' || finding.severity === 'high')
      ? 'security-critical' : 'security-warning';
    sendAll(eventType, {
      file: finding.file,
      line: finding.line,
      rule: finding.rule,
      message: finding.message,
      severity: finding.severity,
    });
  };

  // Q-18: structured message parser — strips advisory <cbArtifact>/<cbAction>
  // markup from streamed assistant text and surfaces artifact/action events
  // to the UI before the corresponding tool_calls fire. No-op on text that
  // contains no markup.
  const structuredPartId = `turn-${Date.now().toString(36)}`;
  const structured = new StreamingMessageParser({
    callbacks: {
      onArtifactOpen: ({ id, title, partId }) => {
        sendAll('artifact-open', { id, title, partId });
      },
      onArtifactClose: ({ id, partId }) => {
        sendAll('artifact-close', { id, partId });
      },
      onActionOpen: ({ artifactId, actionId, action, partId }) => {
        if (action.type === 'file' && action.filePath) {
          sendAll('file-planned', { artifactId, actionId, path: action.filePath, partId });
        }
      },
      onActionStream: ({ artifactId, actionId, action, partId }) => {
        if (action.type === 'file' && action.filePath) {
          sendAll('file-streaming', {
            artifactId,
            actionId,
            path: action.filePath,
            contentDelta: action.content,
            partId,
          });
        }
      },
      onActionClose: ({ artifactId, actionId, action, partId }) => {
        if (action.type === 'file' && action.filePath) {
          sendAll('file-streaming-done', {
            artifactId,
            actionId,
            path: action.filePath,
            content: action.content,
            partId,
          });
        }
      },
    },
  });

  for await (const event of loop) {
    // Skip events after abort (except DONE which we need)
    if (run?.abort.controller?.signal.aborted && event.type !== AgentEvent.DONE) continue;

    switch (event.type) {
      case AgentEvent.TURN_START: {
        // The spinner label is sourced from Glue narrations (see
        // nativeStream/narration.js — opening narration + the 15s interval
        // both emit a 'progress' alongside their 'narration'). We send a
        // neutral first-turn placeholder so the card has *something* to show
        // before Glue's opening narration lands (~1-3s), then leave it alone:
        // every subsequent label is Glue-authored and context-aware.
        const turnNum = event.turn + 1;
        if (turnNum === 1 && emitTurnStartPlaceholder) {
          const msg = 'Getting started...';
          sendAll('progress', { message: msg, data: msg });
          if (run?.progress) {
            run.progress.turn = turnNum;
            run.progress.lastStep = msg;
          }
        } else if (run?.progress) {
          run.progress.turn = turnNum;
        }

        // Q-15: checkpoint conversation every N turns for long sessions
        if (turnNum > 1 && session.conversation) {
          maybeCheckpoint({
            manager: session.conversation,
            sessionId: session.sessionId,
            store: getGlobalCheckpointStore(),
            turnIndex: event.turn,
            buildKey: session.buildStartedAt ?? session.buildCount ?? null,
          }).catch(err => log.debug('Checkpoint skip', { error: err.message }));
        }
        break;
      }

      case AgentEvent.THINKING_DELTA: {
        const len = typeof event.content === 'string' ? event.content.length : 0;
        thinkingCharsForTurn += len;
        sendAll('thinking', { data: event.content });
        // Streaming activity counts as alive — without this the idle
        // timer fires on long reasoning traces (MiniMax-M2.7 routinely
        // streams >2min of <think> when planning a multi-component
        // emit). Bounded-thinking-without-progress is the governor's
        // job, not the idle watchdog's.
        if (onAction) onAction();
        break;
      }

      case AgentEvent.TEXT_DELTA: {
        lastAgentMessage += event.content;
        // Run the accumulated text through the structured parser; emit only
        // the newly-cleaned bytes as 'chunk'. On no-markup turns this is
        // byte-identical to emitting event.content directly.
        const cleaned = structured.parse(structuredPartId, lastAgentMessage);
        if (cleaned.length > cleanedEmittedLen) {
          const delta = cleaned.slice(cleanedEmittedLen);
          cleanedEmittedLen = cleaned.length;
          sendAll('chunk', { text: delta });
        }
        // Visible token flow counts as alive — same reasoning as
        // THINKING_DELTA above.
        if (onAction) onAction();
        break;
      }

      case AgentEvent.TOOL_CALLS_START:
        // Store pending calls for rich progress descriptions
        // call.args is already a parsed object from summarizeToolCall()
        for (const call of event.calls) {
          pendingToolCalls.set(call.id, { name: call.name, args: call.args || {} });
        }
        if (onAction) onAction();
        break;

      case AgentEvent.TOOL_EXECUTING: {
        if (onAction) onAction();
        const pending = pendingToolCalls.get(event.callId);
        const toolName = event.name;
        const toolArgs = pending?.args || {};

        // Build human-readable progress step
        let progressStep = null;
        let actionDetail = null;
        // Deriving the label touches model-supplied tool args (.slice/.split/.map);
        // a malformed arg (some models emit non-string/non-array shapes) must
        // degrade to a generic label, never crash the build.
        try {
        if (toolName === 'write_file' && toolArgs.path) {
          const fname = toolArgs.path.split('/').pop();
          progressStep = `Creating ${fname}`;
          if (toolArgs.content) {
            const preview = toolArgs.content.slice(0, 300).replace(/\n/g, ' ').trim();
            actionDetail = `Creating ${fname}: ${preview}`;
          }
        } else if (toolName === 'edit_file' && toolArgs.path) {
          const fname = toolArgs.path.split('/').pop();
          progressStep = `Editing ${fname}`;
          if (toolArgs.new_string) {
            const preview = toolArgs.new_string.slice(0, 200).replace(/\n/g, ' ').trim();
            actionDetail = `Editing ${fname}: ${preview}`;
          }
        } else if (toolName === 'shell' && toolArgs.command) {
          progressStep = describeCommand(toolArgs.command);
        } else if (toolName === 'read_file' && toolArgs.path) {
          progressStep = `Reading ${toolArgs.path.split('/').pop()}`;
        } else if (toolName === 'multi_edit' && Array.isArray(toolArgs.edits)) {
          const editFileCount = new Set(toolArgs.edits.map(e => e?.path)).size;
          progressStep = `Editing ${editFileCount} file${editFileCount === 1 ? '' : 's'} (${toolArgs.edits.length} changes)`;
        } else if (toolName === 'search_files') {
          progressStep = 'Searching codebase';
        } else if (toolName === 'list_files') {
          progressStep = 'Listing files';
        } else if (toolName === 'dispatch_agent') {
          progressStep = 'Delegating to sub-agent';
        } else if (toolName === 'generate_image' && toolArgs.path) {
          const fname = toolArgs.path.split('/').pop();
          progressStep = `Generating image: ${fname}`;
          if (toolArgs.description) {
            actionDetail = `Generating image ${fname}: ${toolArgs.description.slice(0, 200)}`;
          }
        }
        } catch { /* malformed tool arg — keep generic label, never crash the build */ }

        sendAll('tool-executing', {
          toolName,
          toolArgs,
          ...(progressStep && { progressStep }),
        });

        if (progressStep) {
          sendAll('progress', { message: progressStep, data: progressStep });
          actionLog.push({ toolName, text: actionDetail || progressStep });
          if (run?.progress) run.progress.lastStep = progressStep;
        }
        break;
      }

      case AgentEvent.TOOL_RESULT: {
        if (onAction) onAction();
        if (run) run.toolCallCount = (run.toolCallCount || 0) + 1;
        const toolName = event.name;
        const success = event.success;
        const output = event.output || '';

        // Detect files from write_file / edit_file results
        // Use the tool call args (from pendingToolCalls) — not regex on output strings
        if (success && (toolName === 'write_file' || toolName === 'edit_file')) {
          const pending = pendingToolCalls.get(event.callId);
          const filePath = pending?.args?.path;

          if (filePath) {
            const { relativePath } = normalizePath(session.projectDir, filePath);

            if (relativePath !== 'AGENTS.md' && relativePath !== 'plan.md') {
              fileCount++;
              const content = await readFileContentForWs(session.projectDir, relativePath);
              sendAll('file-created', {
                fileName: relativePath,
                projectId: session.projectId,
                scaffoldId: session.scaffoldId,
                content,
              });
              staticContent.noteFileWritten(relativePath);
              if (run?.progress) run.progress.filesCreated.push(relativePath);

              // Q-22: real-time SAST scan → security WS events for build panel
              if (typeof content === 'string' && content.length > 0) {
                try {
                  const { findings } = sastScan([{ path: relativePath, content }]);
                  for (const f of findings) {
                    emitSecurityFindingOnce(f);
                  }
                } catch (err) {
                  log.debug('SAST scan failed for WS event', { file: relativePath, error: err?.message });
                }
              }

              try {
                await trackFileFromDisk(session.projectDir, session.projectId, filePath);
              } catch (err) {
                log.warn('trackFileFromDisk failed', { file: relativePath, error: err?.message });
              }

            }
          }
        }

        // Detect files from generate_image results
        if (success && toolName === 'generate_image') {
          const pending = pendingToolCalls.get(event.callId);
          const filePath = pending?.args?.path;

          if (filePath && output.startsWith('Generated image saved')) {
            const { relativePath } = normalizePath(session.projectDir, filePath);
            fileCount++;
            sendAll('file-created', {
              fileName: relativePath,
              projectId: session.projectId,
              scaffoldId: session.scaffoldId,
              content: null,
            });
            if (run?.progress) run.progress.filesCreated.push(relativePath);

            try {
              await trackFileFromDisk(session.projectDir, session.projectId, filePath);
            } catch (err) {
              log.warn('trackFileFromDisk failed', { file: relativePath, error: err?.message });
            }

          }
        }

        // Detect files from multi_edit results
        // Parse the output report to find which files were actually modified
        if (success && toolName === 'multi_edit') {
          const pending = pendingToolCalls.get(event.callId);
          const editsList = pending?.args?.edits;
          if (Array.isArray(editsList)) {
            const modifiedLine = output
              .split('\n')
              .find((line) => line.startsWith('Files modified: '));
            const modifiedPaths = new Set(
              (modifiedLine?.slice('Files modified: '.length) || '')
                .split(',')
                .map((entry) => entry.trim())
                .filter(Boolean),
            );
            // Dedupe: only emit file-created once per unique path
            const seen = new Set();
            for (const edit of editsList) {
              if (!edit.path || seen.has(edit.path)) continue;
              seen.add(edit.path);

              // Only the explicit committed-file line is authoritative. A
              // rolled-back result still includes its path in [SKIP]/[FAIL]
              // details and must not increment fileCount or emit file-created.
              const { relativePath } = normalizePath(session.projectDir, edit.path);
              if (!modifiedPaths.has(edit.path) && !modifiedPaths.has(relativePath)) continue;

              if (relativePath !== 'AGENTS.md' && relativePath !== 'plan.md') {
                fileCount++;
                const content = await readFileContentForWs(session.projectDir, relativePath);
                sendAll('file-created', {
                  fileName: relativePath,
                  projectId: session.projectId,
                  scaffoldId: session.scaffoldId,
                  content,
                });
                staticContent.noteFileWritten(relativePath);
                if (run?.progress) run.progress.filesCreated.push(relativePath);

                try {
                  await trackFileFromDisk(session.projectDir, session.projectId, edit.path);
                } catch (err) {
                  log.warn('trackFileFromDisk failed', { file: relativePath, error: err?.message });
                }

              }
            }
          }
        }

        // Detect files created by shell commands
        if (success && toolName === 'shell') {
          const newFiles = await detectNewFiles(session);
          for (const filePath of newFiles) {
            fileCount++;
            const content = await readFileContentForWs(session.projectDir, filePath);
            sendAll('file-created', {
              fileName: filePath,
              projectId: session.projectId,
              scaffoldId: session.scaffoldId,
              content,
            });
            try {
              await trackFileFromDisk(session.projectDir, session.projectId, filePath);
            } catch (err) {
              log.warn('trackFileFromDisk failed', { file: filePath, error: err?.message });
            }
          }
        }

        sendAll('tool-completed', {
          toolName,
          result: output,
          success,
        });

        pendingToolCalls.delete(event.callId);
        break;
      }

      case AgentEvent.TOOL_CALLS_DONE: {
        // Persist assistant + tool result messages from this turn
        const unpersistedMsgs = session.conversation.getUnpersistedMessages();
        if (unpersistedMsgs.length > 0 && session.projectDir) {
          appendToConversationFile(session.projectDir, unpersistedMsgs, session.sessionId)
            .then(() => session.conversation.markAllPersisted())
            .catch(err => log.warn('Failed to persist turn', { error: err.message }));
        }
        break;
      }

      case AgentEvent.USAGE: {
        if (thinkingCharsForTurn > 0) {
          log.info('Turn thinking stream', { sessionId: session.sessionId, chars: thinkingCharsForTurn });
        } else {
          log.info('Turn thinking stream', { sessionId: session.sessionId, chars: 0, note: 'no thinking deltas fired this turn' });
        }
        thinkingCharsForTurn = 0;
        const usage = normalizeUsage(event.usage);
        const { input: inputTok, output: outputTok, cachedInput: cachedTok } = usage;
        // Accumulate for credit debiting at end of build, bucketed by the
        // model actually serving this stream (H2).
        if (run?.tokens) {
          noteFallbackTokenBaseline(run);
          recordBuildUsage(run, usage, event.model);

          // Never reprice earlier work when repair/fallback changes models.
          // Each segment retains its own price card and cache-token protocol.
          const receipt = run.routingReceipt;
          const actualModel = receipt?.actualModel || session.model;
          const atMs = Date.now();
          const cost = estimateBuildTokenCost(run.tokens, actualModel, resolveModel, atMs);
          // Display retail, not the wholesale budget. Pricing outages must not
          // stall the model, and late quotes must never overwrite settlement.
          const tokens = run.tokens;
          const snapshot = [tokens.input, tokens.output, tokens.cachedInput];
          const segments = buildTokenSegments(tokens, actualModel).map(segment => ({
            model: segment.model,
            inputTokens: billableInputTokens(segment, resolveModel(segment.model)?.protocol),
            cachedInputTokens: segment.cachedInput || 0,
            outputTokens: segment.output,
            inputTokensIncludeCached: resolveModel(segment.model)?.protocol !== 'anthropic',
          }));
          const isCurrent = () => run.tokens === tokens && !run.billing.debited
            && snapshot.every((value, index) => value === [tokens.input, tokens.output, tokens.cachedInput][index]);
          const anonymous = !session.userId || session.userId === 'anonymous' || session.userId.startsWith('anon_');
          void Promise.resolve().then(() => anonymous ? 0 : quoteCredits(segments)).then(creditsSpent => {
            if (isCurrent()) sendAll('credits-progress', { creditsSpent, estimated: true });
          }).catch(err => {
            if (isCurrent()) sendAll('credits-progress', { creditsSpent: null, estimated: true });
            log.debug('Live credit quote unavailable', { error: err.message });
          });
          const baseline = receipt?.fallbackTokenBaseline;
          const fallbackCost = baseline
            ? Math.max(0, cost - estimateBuildTokenCost(
              baseline,
              receipt.providerFallback?.fromModel || session.model,
              resolveModel,
              atMs,
            ))
            : null;
          // Publish this build's estimate before checking, so a sibling
          // build on the same key counts it on its next check.
          noteKeyBuildEstimate(session.apiKeyBudget, estimateKeyCredits(cost));
          const breach = buildBudgetBreach({
            totalCost: cost,
            fallbackCost,
            keyBudget: keyBudgetForLiveCheck(session.apiKeyBudget),
          });
          if (breach) {
            log.warn('Build budget exceeded', {
              sessionId: session.sessionId,
              model: actualModel,
              cost: cost.toFixed(4),
              fallbackCost: fallbackCost == null ? null : fallbackCost.toFixed(4),
              limit: breach.limit,
              fallback: breach.fallback,
              inputTokens: run.tokens.input,
              cachedInputTokens: run.tokens.cachedInput,
              outputTokens: run.tokens.output,
            });
            const cause = setAbortCause(run, breach.code, breach.message);
            run?.abort.controller?.abort(cause);
          }
        }
        if (cachedTok > 0) {
          log.info('Prompt cache hit', {
            sessionId: session.sessionId,
            cachedTokens: cachedTok,
            totalInput: inputTok,
            cachePercent: Math.round((cachedTok / inputTok) * 100),
          });
        }
        const convoStats = session.conversation.getStats();
        sendAll('token-usage', {
          inputTokens: inputTok,
          outputTokens: outputTok,
          cachedInputTokens: cachedTok,
          conversationTokens: convoStats.estimatedTokens,
          contextWindow: getContextWindow(session.model),
          isEstimated: event.usage?.estimated === true,
        });
        break;
      }

      case AgentEvent.COMPACTED: {
        const postCompactStats = session.conversation.getStats();
        sendAll('context-compacted', {
          conversationTokens: postCompactStats.estimatedTokens,
          contextWindow: getContextWindow(session.model),
          compactionCount: postCompactStats.compactionCount,
          messageCount: postCompactStats.messageCount,
        });
        sendAll('progress', { message: 'Context compacted — continuing', data: 'Context compacted' });
        // Archive full conversation, then rewrite with compacted messages
        if (session.projectDir) {
          archiveConversation(session.projectDir).catch(err => log.debug('Archive failed', { error: err.message }));
          writeConversationFile(session.projectDir, session.conversation.messages, session.sessionId)
            .then(() => {
              session.conversation._needsFullRewrite = false;
              session.conversation.markAllPersisted();
            })
            .catch(err => log.warn('Failed to rewrite conversation', { error: err.message }));

          // Persist extracted decisions to metadata so they survive future compaction cycles
          const newDecisions = session.conversation.consumeExtractedDecisions();
          if (newDecisions.length > 0) {
            readMetadata(session.projectDir).then(meta => {
              if (!meta) return;
              const existing = meta.decisions || [];
              meta.decisions = [...existing, ...newDecisions].slice(-30); // cap at 30
              return writeMetadata(session.projectDir, meta);
            }).catch(err => log.debug('Failed to persist decisions', { error: err.message }));
          }
        }
        break;
      }

      case AgentEvent.WARNING:
        // Q-15 Phase 1 — relay turn-budget warning to the UI so the user
        // can save / wrap up before maxTurns is reached.
        sendAll('warning', {
          kind: event.kind,
          turn: event.turn,
          maxTurns: event.maxTurns,
          remaining: event.remaining,
          message: event.message,
        });
        break;

      case AgentEvent.STEERING_MESSAGES:
        if (onAction) onAction();
        // Label by source: post-edit type errors are not preview failures.
        sendAll('progress', steeringProgress(event));
        break;

      case AgentEvent.GOVERNOR_NUDGE:
        // Upper-harness intervened with a synthetic user message.
        // Surface as a build-pane bubble so the user sees "I noticed
        // the model wasn't making progress and asked it to commit to
        // a tool call." Distinct event (not narration) so the chat
        // can render it differently — system-style, no avatar pulse.
        log.info('Governor nudge injected', {
          sessionId: session.sessionId,
          turn: event.turn,
          reason: event.reason,
          nudgeCount: event.nudgeCount,
        });
        sendAll('build-governor', {
          kind: 'nudge',
          reason: event.reason,
          nudgeCount: event.nudgeCount,
          message: governorMessageForUser(event),
        });
        break;

      case AgentEvent.GOVERNOR_STOP:
        // Governor decided to stop the loop. Surface to the user — this
        // is closer to a "build ended early" signal than an error, but
        // they should see it.
        log.warn('Governor stopped the loop', {
          sessionId: session.sessionId,
          turn: event.turn,
          reason: event.reason,
          nudgeCount: event.nudgeCount,
          detail: event.detail ?? null,
        });
        sendAll('progress', {
          message:
            event.reason === 'repeated-output'
              ? 'Stopped — the model was repeating itself.'
              : event.reason === 'too-many-nudges'
                ? 'Stopped — the model could not commit to a tool call after several attempts.'
                : event.reason === 'repeat-file-touch'
                  ? `Stopped — the model rewrote ${event.detail?.path || 'the same file'} repeatedly without progress.`
                  : event.reason === 'stuck-repetition'
                    ? 'Stopped — the model kept issuing the same tool call without converging.'
                    : event.reason === 'tool-error-spiral'
                      ? 'Stopped — the model kept retrying tool calls that fail.'
                      : 'Stopped by the build governor.',
          data: `governor-stop:${event.reason}`,
        });
        sendAll('build-governor', {
          kind: 'stop',
          reason: event.reason,
          nudgeCount: event.nudgeCount,
          detail: event.detail,
          message: governorMessageForUser({ ...event, kind: 'stop' }),
        });
        break;

      case AgentEvent.DONE:
        doneEvent = event;
        break;

      case AgentEvent.ERROR:
        if (event.fatal) {
          // Capture the internal failure here, but do not tell the workspace
          // that the build failed yet. A model pass can stop after writing
          // useful files (for example, repetition protection) and still pass
          // build validation or recover through the bounded QA repair ladder.
          // The terminal completion handler owns the customer-facing error
          // once the pipeline has actually decided its final outcome.
          captureError(event.cause || new Error(event.error || 'LLM stream error'), {
            session_id: session.sessionId,
            project_id: session.projectId,
            provider: typeof event.provider === 'string'
              ? event.provider
              : event.provider?.providerId ?? 'unknown',
            model: event.model,
            turn: event.turn,
            status_code: event.statusCode,
            context_error: event.contextError,
          });
        }
        break;

      case AgentEvent.ASSISTANT_MESSAGE:
        // Internal event — no WS message
        break;
    }
  }

  return { fileCount, doneEvent, lastAgentMessage };
}
