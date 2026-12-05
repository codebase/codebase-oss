import { notifications } from '@mantine/notifications';
import { handleAttemptPreserved } from './attemptHandlers';
import type { ToolExecution, Message, SteeringItem, QualityPassState } from '../../types';
import { STEERING_QUEUE_CAP } from '../../types';
import type { WsHandlerContext, WsPayload } from './types';
import { toolStatusActive, toolStatusDone, toolGlyph } from '../../components/toolStatus';
import { dedupeAdjacentAssistantReplies } from './restoredReplies';

function markBuildActive(ctx: WsHandlerContext): void {
  // A new build means the next completion is genuinely new, not a re-delivery.
  resetCompletionDedup();
  ctx.setIsGenerating(true);
  ctx.setBuildCompleted(false);
  ctx.setWsPreviewOverride(null);
}

export function handleFollowUpBuildStarted(data: WsPayload, ctx: WsHandlerContext): void {
  // Freeze steps into any previous unfrozen timeline messages before resetting
  ctx.setMessages((prev) => {
    const frozen = prev.map(m => {
      try {
        const parsed = JSON.parse(m.content);
        if (
          (parsed.type === 'follow-up-timeline' || parsed.type === 'assistant-summary') &&
          !parsed._frozen
        ) {
          return {
            ...m,
            content: JSON.stringify({
              ...parsed,
              _frozen: true,
              _steps: ctx.progressStepsRef.current,
              _subtitle: ctx.timelineSubtitleRef.current,
              _narration: ctx.latestNarrationRef.current,
            }),
          };
        }
      } catch { /* non-JSON payload from server — skip structured parse */ }
      return m;
    });
    return [...frozen, {
      id: `follow-up-timeline-${Date.now()}`,
      role: 'assistant' as const,
      content: JSON.stringify({
        type: 'follow-up-timeline',
        data: { title: data.title || 'Working on your changes...' },
      }),
      timestamp: new Date().toISOString(),
    }];
  });
  ctx.setProgressSteps([]);
  ctx.setBuildLog([]);
  ctx.setBuildCreditsSpent(0);
  ctx.setPreviewErrors([]);
  ctx.setShowPreviewErrors(false);
  ctx.setCurrentProgressStep('');
  ctx.setTimelineSubtitle('');
  ctx.setLatestNarration('');
  ctx.setLastConfidence(null);
  resetCompletionDedup();
  ctx.setIsGenerating(true);
  ctx.setBuildCompleted(false);
  ctx.setBuildOutcome(null);
  ctx.setWsPreviewOverride(null);
  ctx.setPreviewReadyEarly(false);
  ctx.setPreviewContentStarted(false);
  ctx.setQualityPass(null);
}

export function handlePhaseStarted(data: WsPayload, ctx: WsHandlerContext): void {
  markBuildActive(ctx);

  ctx.addLog('phase', data.phaseName || 'New phase', data.phaseDescription);
  // Logs are now in the bottom panel — don't switch away from the current tab
}

export function handleTaskCreated(data: WsPayload, ctx: WsHandlerContext): void {
  markBuildActive(ctx);

  ctx.addLog('task', data.content || data.taskId || 'Task created', undefined, 'pending');
}

export function handleTaskCompleted(data: WsPayload, ctx: WsHandlerContext): void {
  markBuildActive(ctx);

  ctx.addLog('task', data.content || data.taskId || 'Task completed', undefined, 'done');
}

export function handleToolExecuting(data: WsPayload, ctx: WsHandlerContext): void {
  if (data.toolName) {
    markBuildActive(ctx);
    const args = data.args ?? data.toolArgs;


    if (data.progressStep) {
      ctx.setProgressSteps(prev => {
        if (!prev.includes(data.progressStep)) {
          return [...prev, data.progressStep];
        }
        return prev;
      });
    }

    const execution: ToolExecution = {
      id: `tool-${Date.now()}`,
      name: data.toolName,
      status: 'executing',
      args,
      timestamp: new Date().toISOString(),
    };
    ctx.setToolExecutions((prev) => [...prev, execution]);
    // Friendly active line ("Writing App.tsx"); raw tool name + args go in the
    // expandable detail for anyone who wants the mechanics.
    const argsDetail = args ? JSON.stringify(args, null, 2) : undefined;
    const detail = [data.progressStep, argsDetail].filter(Boolean).join('\n\n') || undefined;
    ctx.addLog('tool', `${toolGlyph(data.toolName)} ${toolStatusActive(data.toolName, args)}`, detail, 'running');
  }
}

export function handleToolCompleted(data: WsPayload, ctx: WsHandlerContext): void {
  if (data.toolName) {

    // Friendly done line ("Wrote App.tsx"); full result in expandable detail.
    const resultStr = data.result ? String(data.result) : '';
    const resultPreview = resultStr.slice(0, 200);
    ctx.addLog('tool', `${toolGlyph(data.toolName)} ${toolStatusDone(data.toolName, data.args)}`, resultStr.length > 0 ? (resultStr.length > 200 ? resultStr : resultPreview) : undefined, 'done');
    ctx.setToolExecutions((prev) =>
      prev.map((exec) =>
        exec.name === data.toolName && exec.status === 'executing'
          ? { ...exec, status: data.success === false ? 'error' : 'completed', result: data.result }
          : exec
      )
    );
  }
}

// Patterns that indicate raw build tool output (not meaningful progress steps)
const BUILD_NOISE_RE = /^(https?:\/\/|dist\/|\.\/dist\/|\d+:\s*<|rendering chunks|computing gzip|✓\s*\d+\s*modules?\s+transformed|built in \d|vite v\d|\d+\.\d+\s*kB|\S+\.(js|css)\s+\d)/i;
const BUILD_NOISE_INCLUDES = ['modules transformed', 'kB |', 'gzip:', 'rendering chunks', 'computing gzip'];
const PROVIDER_WAIT_RE = /^(?:Still )?Waiting for an available model slot\b/i;
// Live build-queue position ("You're in line — position 2 of 5, ..." or
// "Preview fix is in line — ..."). Each update replaces the last.
const BUILD_QUEUE_RE = /^(?:You're|You\u2019re|.+? is) in line\b/i;

function isBuildNoise(msg: string): boolean {
  if (BUILD_NOISE_RE.test(msg)) return true;
  const lower = msg.toLowerCase();
  return BUILD_NOISE_INCLUDES.some(n => lower.includes(n));
}

export function handlePlanningOrProgress(data: WsPayload, ctx: WsHandlerContext): void {
  if (data.message || data.data) {
    const rawMessage = data.message || data.data || 'Working...';
    const isTerminalProgress = data.data === 'qa-failed'
      || data.data === 'Rolled back'
      || data.data === 'max-turns-soft'
      || /build did not pass qa|rolled back to previous working version|per-build action cap/i.test(rawMessage);
    if (!isTerminalProgress) {
      markBuildActive(ctx);
    }

    // Refresh only at backend-confirmed runnable checkpoints. Next emits after
    // a controlled restart; static projects emit after structural and
    // server-side validation. File events and restart notices are not safe
    // checkpoints and must not replace the working iframe.
    if (data.data === 'next-preview-refresh' || data.data === 'static-preview-refresh') {
      ctx.setPreviewRefreshKey((key) => key + 1);
    }


    // Clean up the message - strip thinking tags (and their content), emojis, and "Processing turn X" type messages
    let cleanMessage = rawMessage
      .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/g, '') // strip full blocks
      .replace(/<\/?think(?:ing)?>/g, '') // strip any orphaned tags
      .trim();
    if (cleanMessage.includes('\u{1F9E0}')) {
      cleanMessage = cleanMessage.split('\u{1F9E0}')[1]?.trim() || cleanMessage;
    }
    if (cleanMessage.includes('\u{1F504} Processing turn')) {
      cleanMessage = 'Planning and executing...';
    }
    if (cleanMessage.includes('\u{1F527} Planning to execute:')) {
      cleanMessage = cleanMessage.replace('\u{1F527} Planning to execute:', 'Preparing to use').trim();
    }
    if (cleanMessage.includes('\u2699\uFE0F Executing')) {
      cleanMessage = cleanMessage.replace('\u2699\uFE0F Executing', 'Running').replace('...', '').trim();
    }
    if (cleanMessage.includes('\u{1F527} Executing')) {
      cleanMessage = cleanMessage.replace('\u{1F527} Executing', 'Running').trim();
    }
    // Filter out raw turn counter messages
    if (/^Turn \d+\/\d+$/.test(cleanMessage) || /^Turn \d+$/.test(cleanMessage)) {
      cleanMessage = 'Working...';
    }

    // Note: buildCompleted is set only by the 'build-done' handler, not from message content.
    // This prevents the preview tab from turning green while the build is still finalizing.

    // Filter out raw build tool output (URLs, asset paths, gzip stats, etc.)
    // These go to the build log, not the user-facing timeline
    if (isBuildNoise(cleanMessage)) {
      ctx.addLog('info', cleanMessage);
      return;
    }

    // Update current progress step (cycling through)
    ctx.setCurrentProgressStep(cleanMessage);
    // Also add to progress steps array for history
    ctx.setProgressSteps(prev => {
      const replaceRe = data.queueKind === 'provider'
        ? PROVIDER_WAIT_RE
        : data.queueKind === 'build-queue' ? BUILD_QUEUE_RE : null;
      if (replaceRe) {
        const existingIndex = prev.findIndex(step => replaceRe.test(step));
        if (existingIndex >= 0) {
          const next = [...prev];
          next[existingIndex] = cleanMessage;
          return next;
        }
      }
      if (!prev.includes(cleanMessage)) {
        return [...prev, cleanMessage];
      }
      return prev;
    });
  }
}

// Rolling window so long chain-of-thought (MiniMax can stream for 2 min) doesn't
// unbounded-grow the streaming narration element in the DOM.
const THINKING_DISPLAY_MAX_CHARS = 2000;

export function handleThinking(data: WsPayload, ctx: WsHandlerContext): void {
  // Intentionally NOT touching currentProgressStep — that field is rendered
  // below the chat list and growing/shrinking it causes the left panel to
  // jump every time the model toggles thinking mode.
  const delta = typeof data.data === 'string' ? data.data : '';
  if (!delta) return;
  markBuildActive(ctx);
  ctx.setStreamingNarration(prev => {
    const next = prev + delta;
    return next.length > THINKING_DISPLAY_MAX_CHARS
      ? next.slice(next.length - THINKING_DISPLAY_MAX_CHARS)
      : next;
  });
}

// Maps backend phase strings to user-facing copy for the silent-window heartbeat.
function heartbeatPhaseLabel(phase: unknown): string {
  switch (phase) {
    case 'planning': return 'Reading your plan';
    case 'testing': return 'Testing';
    case 'repair': return 'Repairing';
    case 'building':
    default: return 'Working';
  }
}

export function handleSteeringQueue(data: WsPayload, ctx: WsHandlerContext): void {
  const items = Array.isArray(data?.items) ? data.items : [];
  const normalized: SteeringItem[] = items
    .filter((it): it is SteeringItem =>
      it && typeof it === 'object' && typeof it.id === 'string' && typeof it.text === 'string')
    .slice(0, STEERING_QUEUE_CAP);
  ctx.setSteeringQueue(normalized);
}

export function handleSteeringRejected(data: WsPayload, _ctx: WsHandlerContext): void {
  const reason = typeof data?.reason === 'string' ? data.reason : 'rejected';
  const message = reason === 'queue-full'
    ? `Steering queue is full (${data?.cap ?? STEERING_QUEUE_CAP}). Delete one before adding more.`
    : reason === 'too-long'
      ? 'That steering message is too long.'
      : reason === 'not-running'
        ? 'No build is running — send it as a regular message instead.'
        : reason === 'unknown-id'
          ? 'That steer was already drained or removed.'
          : `Steer rejected (${reason}).`;
  notifications.show({
    color: 'yellow',
    title: 'Steer not added',
    message,
    autoClose: 4000,
  });
}

export function handleHeartbeat(data: WsPayload, ctx: WsHandlerContext): void {
  // A heartbeat is a keepalive, NOT evidence a build is running — so it must
  // NOT call markBuildActive. On a completed build that a mobile client
  // reopens/reconnects to, a stray heartbeat resurrecting isGenerating (with no
  // completion event to follow) wedged the UI on the build screen and, in Easy
  // Mode, re-fired the build in a loop. The real build-start paths (handleSend,
  // session-restored buildRunning) own the generating state.
  //
  // Its only job here is an early phase placeholder BEFORE real progress steps
  // arrive; LiveStatusLine owns the live elapsed clock. Embedding a heartbeat's
  // point-in-time duration here leaves a stale "50s elapsed" action visible for
  // the rest of a long build.
  if (ctx.progressStepsRef.current.length > 0) return;
  ctx.setCurrentProgressStep(heartbeatPhaseLabel(data.phase));
}

export function handleStopped(_data: WsPayload, ctx: WsHandlerContext): void {
  const data = _data || {};
  const preservePreview = data.preservePreview === true || data.previewState?.status === 'ready';
  const fallback = data.cause === 'idle-timeout'
    ? 'Build stopped after several minutes without model or tool activity.'
    : data.cause === 'build-timeout'
      ? 'Build stopped after hitting the build timeout.'
      : data.cause === 'budget-exceeded'
        ? 'Build stopped after hitting the safety budget.'
        : data.cause === 'user-cancelled'
          ? 'Build stopped by user.'
          : data.cause
            ? 'Build stopped before completion.'
            : 'Build stopped by user';
  const message = typeof data.message === 'string' && data.message.trim()
    ? data.message
    : fallback;

  if (data.previewState?.status) {
    ctx.setWsPreviewOverride(data.previewState);
  }

  if (preservePreview) {
    ctx.setPreviewErrors([]);
    ctx.setShowPreviewErrors(false);
    ctx.setPreviewRefreshKey((key) => key + 1);
  }

  ctx.setIsGenerating(false);
  ctx.setPreviewReadyEarly(false);
  ctx.setPreviewContentStarted(false);
  ctx.setQualityPass(null);
  // The server is authoritative about whether this was a follow-up with a
  // usable prior preview. Initial-build cancellation returns to idle; stopped
  // follow-ups keep the last completed preview available for further edits.
  ctx.setBuildCompleted(preservePreview);
  ctx.setBuildOutcome('aborted');
  ctx.setCurrentProgressStep('');
  ctx.setStopCause(typeof data.cause === 'string' ? data.cause : null);
  ctx.setStopMessage(message);
  ctx.addLog('info', message);
}

// Guard against duplicate completion events (backend may send >1 in rapid succession)
let lastCompletionTime = 0;
/** Identity of the last build we rendered a completion card for. */
let completedBuildKey = '';

/**
 * Called when a new build starts, so the next completion is treated as new
 * rather than as a re-delivery of the previous one.
 */
export function resetCompletionDedup(): void {
  completedBuildKey = '';
  lastCompletionTime = 0;
}

export function handleCompletion(data: WsPayload, ctx: WsHandlerContext): void {
  const now = Date.now();
  // Conversational reply, not a build ("hi", "thanks", capability questions —
  // pre-project via the intent gate, or mid-project text-only follow-ups).
  // Render it as chat and touch NOTHING build-shaped: no buildCompleted, no
  // file list, no preview-tab switch. Fill the empty assistant bubble the
  // send handler pre-creates; append only if there isn't one.
  //
  // Chat-only replies carry no turn id and are sent to the asking socket only
  // (never fanned out to stale sockets), so they skip de-duplication: two
  // quick or identical replies ("Sure!") are both real. They also leave the
  // build de-dup state alone.
  if (data.chatOnly) {
    const replyText = String(data.summary || data.message || '');
    ctx.setMessages((prev) => {
      const next = [...prev];
      for (let i = next.length - 1; i >= 0; i--) {
        const msg = next[i];
        if (msg && msg.role === 'assistant') {
          if (!msg.content) {
            next[i] = { ...msg, content: replyText };
            return next;
          }
          break;
        }
      }
      return [...next, {
        id: `chat-${Date.now()}`,
        role: 'assistant' as const,
        content: replyText,
        timestamp: new Date().toISOString(),
      }];
    });
    ctx.setLatestChatReply(replyText);
    ctx.setIsGenerating(false);
    ctx.setCurrentProgressStep('');
    ctx.currentResponse.current = '';
    return;
  }

  // Duplicate suppression on TWO axes, because a 3-second window alone was not
  // enough: users saw the completion card stack up many times in one session.
  //
  //  - time: the backend broadcasts to every socket registered for the session,
  //    so a client that reconnected several times receives the same event once
  //    per stale socket, all within milliseconds.
  //  - identity: a completion for a build we have already completed is a
  //    re-delivery, not a new result, however long ago it was. Without this a
  //    slow duplicate (>3s) still appended another card.
  //
  // A genuine follow-up build clears `completedBuildKey` when it starts, so
  // real subsequent completions are never swallowed.
  if (now - lastCompletionTime < 3000) {
    console.warn('Ignoring duplicate completion event (received within 3s of previous)');
    return;
  }
  const buildKey = String(data.buildId || data.projectId || '') + '|' + String(data.summary || '').slice(0, 80);
  if (buildKey.length > 1 && buildKey === completedBuildKey) {
    console.warn('Ignoring re-delivered completion for an already-completed build');
    return;
  }
  completedBuildKey = buildKey;
  lastCompletionTime = now;

  // Set projectId if provided
  if (data.projectId) {
    ctx.setProjectId((prev: string | null) => prev || data.projectId);
  }

  // Populate files from completion payload (refreshProjectFiles result)
  if (Array.isArray(data.files) && data.files.length > 0) {
    ctx.setFiles(data.files.map((f: Record<string, string | number>) => ({
      name: String(f.name || ''),
      path: String(f.path || ''),
      type: 'file' as const,
      fullPath: f.fullPath ? String(f.fullPath) : undefined,
      size: typeof f.size === 'number' ? f.size : undefined,
    })));

  }

  // Mark build as done and refresh preview
  ctx.setIsGenerating(false);
  if (data.status === 'incomplete') ctx.setBuildOutcome('incomplete');
  ctx.setBuildCompleted(true);
  ctx.setPreviewReadyEarly(false);
  ctx.setPreviewContentStarted(false);
  ctx.setQualityPass(null);
  ctx.setPreviewRefreshKey(k => k + 1);
  ctx.currentResponse.current = '';
  ctx.setCurrentProgressStep('');

  // Auto-switch to the Preview tab on success so the user sees their app
  // immediately. Skip on rollback — no point directing them to an empty
  // preview. The Convex previewState subscription drives iframe visibility
  // from there; if it doesn't resolve we fall back below.
  if (!data.rolledBack) {
    ctx.setActiveTab('preview');
  }

  // Refresh git history
  ctx.refreshCommits();

  // A rolled-back follow-up can still be viewed or kept (attempt-preserved).
  if (data.rolledBack && data.preservedAttempt) {
    handleAttemptPreserved(data.preservedAttempt, ctx);
  }

  // Add completion message with confidence
  // Track build duration
  if (typeof data.buildDurationMs === 'number') {
    ctx.setLastBuildDurationMs(data.buildDurationMs);
  }

  const conf = typeof data.confidence === 'number' ? data.confidence : null;
  const confLabel = conf !== null ? (conf >= 90 ? '' : conf >= 70 ? ' (some warnings)' : ' (low confidence)') : '';
  const durationLabel = typeof data.buildDurationMs === 'number'
    ? ` in ${data.buildDurationMs >= 60000 ? `${(data.buildDurationMs / 60000).toFixed(1)}m` : `${(data.buildDurationMs / 1000).toFixed(1)}s`}`
    : '';
  ctx.addLog('info', `${data.status === 'incomplete' ? 'Build needs attention' : 'Build complete'} — ${data.files?.length || 0} file(s)${durationLabel}${confLabel}`);
  ctx.setLastConfidence(conf);
  const completionText = data.summary || data.message || 'Build complete!';
  // Freeze any unfrozen timeline/summary cards so they keep their state
  ctx.setMessages((prev) => {
    const frozen = prev.map(m => {
      try {
        const parsed = JSON.parse(m.content);
        if (
          (parsed.type === 'follow-up-timeline' || parsed.type === 'assistant-summary') &&
          !parsed._frozen
        ) {
          return {
            ...m,
            content: JSON.stringify({
              ...parsed,
              _frozen: true,
              _steps: ctx.progressStepsRef.current,
              _subtitle: ctx.timelineSubtitleRef.current,
              _narration: ctx.latestNarrationRef.current,
            }),
          };
        }
      } catch { /* non-JSON payload from server — skip structured parse */ }
      return m;
    });
    if (data.replayed === true) {
      for (let i = frozen.length - 1; i >= 0; i--) {
        const message = frozen[i];
        if (!message) continue;
        if (message.role === 'user') break;
        if (message.role === 'assistant' && message.content === completionText) {
          const next = [...frozen];
          next[i] = { ...message, id: `completion-replay-${data.replayCursor ?? now}` };
          return next;
        }
      }
    }
    return [...frozen, {
      id: `completion-${Date.now()}`,
      role: 'assistant' as const,
      content: completionText,
      timestamp: new Date().toISOString(),
      _confidence: conf,
    } as Message & { _confidence?: number | null }];
  });
  // TTS: speak build completion summary
  ctx.setLatestChatReply(completionText);

  // Auto-save after completion messages (follow-up responses)
  setTimeout(() => ctx.saveSessionRef.current?.(), 800);
}

export function handleCompleteOrDone(data: WsPayload, ctx: WsHandlerContext): void {
  if (data.previewState?.status) {
    ctx.setWsPreviewOverride(data.previewState);
  }

  if (data.chatOnly) {
    ctx.setIsGenerating(false);
    ctx.setCurrentProgressStep('');
    ctx.currentResponse.current = '';
    setTimeout(() => ctx.saveSessionRef.current?.(), 800);
    return;
  }

  // Reconcile the build outcome on every terminal event so the build
  // surface can leave its in-progress state for the correct final one. The backend sends one of:
  //   - completion + done   (clean success)
  //   - progress(qa-failed) + done({qaFailed:true})
  //   - completion(rolledBack:true) + done    (repair couldn't recover)
  //   - stopped (handled separately as 'aborted' in handleStopped)
  // Without this, the card stays "In progress" forever after qa-failed.
  if (data.buildIncomplete) {
    ctx.setBuildOutcome('incomplete');
  } else if (data.qaFailed) {
    ctx.setBuildOutcome('qa-failed');
  } else if (data.rolledBack) {
    ctx.setBuildOutcome('rolled-back');
  } else {
    ctx.setBuildOutcome('success');
  }
  ctx.setPreviewReadyEarly(false);
  ctx.setPreviewContentStarted(false);
  ctx.setQualityPass(null);

  // The backend sends 'completion' then 'done' for every build.
  // handleCompletion already added the completion message card, set
  // buildCompleted, resolved preview, and refreshed commits. If we
  // already processed a completion within the last 5s, just ensure
  // generating state is cleared and trigger a save — don't duplicate.
  const now = Date.now();
  if (now - lastCompletionTime < 5000) {
    ctx.setIsGenerating(false);
    ctx.setBuildCompleted(true);
    ctx.setCurrentProgressStep('');
    ctx.currentResponse.current = '';
    setTimeout(() => ctx.saveSessionRef.current?.(), 800);
    return;
  }

  // Fallback: 'done' arrived without a preceding 'completion' event.
  // The qa-failed path takes this branch on purpose — the backend
  // intentionally skips 'completion' when QA fails so the success
  // banner never flashes; reconcile state and surface the failure.
  if (data.buildIncomplete) {
    ctx.addLog('info', 'Build needs attention — your preview is still available. This attempt was not charged.');
  } else if (data.qaFailed) {
    ctx.addLog('error', 'Build needs attention — showing the last working preview when available');
  } else {
    ctx.addLog('info', 'Done');
  }
  ctx.setIsGenerating(false);
  ctx.setBuildCompleted(true);
  ctx.setPreviewRefreshKey(k => k + 1);
  ctx.currentResponse.current = '';
  ctx.setCurrentProgressStep('');

  ctx.refreshCommits();
  setTimeout(() => ctx.saveSessionRef.current?.(), 800);
}

// ─── Ready-early protocol ──────────────────────────────────────────────
// The backend announces the app servable as soon as the model loop has ended
// and the tree builds and validates (`preview-ready-early`), then runs its
// browser checks, repair and finishing as a quality pass (`quality-pass`)
// before `done`. Work that does not change the verdict runs after `done`:
// the summary sentence (`completion-summary`), image generation and the
// advisory review (`preview-reload`, `quality-notes`). None of these events
// may flip a build back into its building state, so none of them call
// markBuildActive.

function fmtSince(ms: unknown): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? ` after ${s}s` : ` after ${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

export function handlePreviewReadyEarly(data: WsPayload, ctx: WsHandlerContext): void {
  if (data?.previewState?.status === 'ready') {
    ctx.setWsPreviewOverride(data.previewState);
  }
  ctx.setPreviewReadyEarly(true);
  // The served tree changed under the frame: remount so a dist/ preview
  // shows the app instead of the scaffold starter.
  ctx.setPreviewRefreshKey((key) => key + 1);
  ctx.setActiveTab('preview');
  ctx.addLog('info', `Your app is ready${fmtSince(data?.sinceBuildStartMs)} — still polishing`);
}

/**
 * A static preview reloads live, so the first write to its served root is the
 * moment the starter page becomes the user's app. Lift the first-build overlay;
 * the build itself is still running, so nothing else changes.
 */
export function handlePreviewContentStarted(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setPreviewContentStarted(true);
  ctx.addLog('info', `Your app is starting to appear in the preview${fmtSince(data?.sinceBuildStartMs)}`);
}

export function qualityPassFinishedLine(data: WsPayload): string {
  const attempts = typeof data?.repairAttempts === 'number' ? data.repairAttempts : 0;
  switch (data?.result) {
    case 'clean': return 'Checks passed';
    case 'patched': return `Checks passed after ${attempts} fix${attempts === 1 ? '' : 'es'}`;
    case 'notes': return 'Checks passed with notes';
    case 'rolled-back': return 'Checks failed — changes rolled back';
    default: return 'Checks could not be completed';
  }
}

export function handleQualityPass(data: WsPayload, ctx: WsHandlerContext): void {
  const phase = data?.phase;
  if (phase !== 'started' && phase !== 'step' && phase !== 'finished') return;
  const next: QualityPassState = {
    phase,
    ...(typeof data.step === 'string' ? { step: data.step } : {}),
    ...(typeof data.message === 'string' ? { message: data.message } : {}),
    ...(typeof data.result === 'string' ? { result: data.result as QualityPassState['result'] } : {}),
    ...(typeof data.patched === 'boolean' ? { patched: data.patched } : {}),
    ...(typeof data.repairAttempts === 'number' ? { repairAttempts: data.repairAttempts } : {}),
    ...(data.background === true ? { background: true } : {}),
  };
  // Background steps arrive after done; they belong in the log, not the
  // build surface, which has already settled.
  if (!next.background) ctx.setQualityPass(next);
  if (phase === 'step' && next.message) ctx.addLog('info', next.message);
  if (phase === 'finished') ctx.addLog('info', qualityPassFinishedLine(data));
}

/** The summarizer's sentence replaces the generic line `done` shipped with. */
export function handleCompletionSummary(data: WsPayload, ctx: WsHandlerContext): void {
  const summary = typeof data?.summary === 'string' ? data.summary.trim() : '';
  if (!summary) return;
  ctx.setMessages((prev) => {
    for (let i = prev.length - 1; i >= 0; i--) {
      const msg = prev[i];
      if (msg?.role === 'user') break;
      if (msg && msg.role === 'assistant' && msg.id.startsWith('completion-')) {
        if (msg.content === summary) return prev;
        const next = [...prev];
        next[i] = { ...msg, content: summary };
        return dedupeAdjacentAssistantReplies(next);
      }
    }
    return prev;
  });
}

/** The tree changed after done (generated images, a review patch): remount. */
export function handlePreviewReload(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setPreviewRefreshKey((key) => key + 1);
  void ctx.refreshCommits();
  const count = Array.isArray(data?.files) ? data.files.length : 0;
  const line = data?.reason === 'images'
    ? `Added ${count} generated image${count === 1 ? '' : 's'} — preview refreshed`
    : data?.reason === 'review-patch'
      ? 'Applied review fixes — preview refreshed'
      : 'Preview refreshed';
  ctx.addLog('info', line);
}

/** The started preview server stopped serving after done. Advisory only:
 *  the build's verdict and bill are final; this tells the user what to look at. */
export function handlePreviewDegraded(data: WsPayload, ctx: WsHandlerContext): void {
  const hint = typeof data?.hint === 'string' && data.hint.trim()
    ? data.hint
    : `Preview problem: ${data?.reason || 'unknown'}`;
  ctx.addLog('error', hint);
  notifications.show({
    color: 'yellow',
    title: 'Preview needs attention',
    message: hint,
    autoClose: 6000,
  });
}
