import { notifications } from '@mantine/notifications';
import type { WsHandlerContext, WsPayload } from './types';
import type { QualityNotes } from '../../types';
import type { AuthModalReason } from '@/components/auth/AuthModal';
import { FIRST_QUESTION_FAILURE_MESSAGE } from '../../components/workspaceFailureRecovery';
import { handleAttemptRefusal } from './attemptHandlers';
import { applyPreQueueOutcome, parsePreQueueOutcome } from './preQueueOutcome';
import { MODEL_AVAILABILITY_CHANGED_EVENT } from '../useModels';

const BUILD_TRIGGERING_ACTIONS = new Set([
  'message',
  'questionAnswer',
  'questionsAnswers',
  'skipQuestions',
  'approve-plan',
  'revise-plan',
  'import-plan',
  'follow-up',
]);

function surfaceErrorInChat(message: string, ctx: WsHandlerContext): void {
  ctx.setMessages((prev) => {
    const last = prev[prev.length - 1];
    if (last && last.role === 'assistant' && last.content === '') {
      return [...prev.slice(0, -1), { ...last, content: message }];
    }
    return [...prev, {
      id: `error-${Date.now()}`,
      role: 'assistant',
      content: message,
      timestamp: new Date().toISOString(),
    }];
  });
}

export function handleTokenUsage(data: WsPayload, ctx: WsHandlerContext): void {
  const totalTokens = (data.inputTokens || 0) + (data.outputTokens || 0);
  const cached = data.cachedInputTokens || 0;
  const detail = [
    cached > 0 ? `Cached: ${cached.toLocaleString()}` : null,
    data.reasoningTokens ? `Reasoning: ${data.reasoningTokens.toLocaleString()}` : null,
  ].filter(Boolean).join(' | ') || undefined;
  ctx.addLog('tokens', `${totalTokens.toLocaleString()} tokens (${(data.inputTokens || 0).toLocaleString()} in / ${(data.outputTokens || 0).toLocaleString()} out)`, detail);
}

/**
 * Advisory findings from a passing build (launch T1.3). Rendered as a card
 * with fix/dismiss — never as a chat message, never auto-repaired.
 */
export function handleQualityNotes(data: WsPayload, ctx: WsHandlerContext): void {
  if (!data || !Array.isArray(data.primary) || !Array.isArray(data.more) || typeof data.headline !== 'string') return;
  ctx.setQualityNotes(data as QualityNotes);
}

/**
 * Codebase Auto picked a model for this build. Show it where the current
 * model is displayed, but leave the user's saved preference alone — the
 * router's choice is per build, the preference is theirs.
 */
export function handleModelRouting(data: WsPayload, ctx: WsHandlerContext): void {
  const model = typeof data?.model === 'string' ? data.model : null;
  if (!model) return;
  ctx.setCurrentModel(model);
  const reason = typeof data.reason === 'string' ? ` (${data.reason.replace(/-/g, ' ')})` : '';
  ctx.addLog('info', `Codebase Auto routed to ${model}${reason}`);
}

/**
 * The chosen model's provider could not serve this build, so another model
 * is doing the work. Say so plainly and show the model that is actually
 * running; the user's saved choice stays theirs.
 */
export function handleModelFallback(data: WsPayload, ctx: WsHandlerContext): void {
  const toModel = typeof data?.toModel === 'string' ? data.toModel : null;
  if (!toModel) return;
  ctx.setCurrentModel(toModel);
  const toName = typeof data.toModelName === 'string' ? data.toModelName : toModel;
  const fromName = typeof data.fromModelName === 'string'
    ? data.fromModelName
    : typeof data.fromModel === 'string' ? data.fromModel : 'The selected model';
  const message = typeof data.message === 'string' && data.message
    ? data.message
    : `${fromName} is temporarily unavailable, so ${toName} is building this instead.`;
  ctx.addLog('info', message);
  ctx.setCurrentProgressStep(message);
  // The progress line is overwritten by the next step, so the swap needs a
  // notice that stays long enough to read.
  notifications.show({ title: 'Model switched', message, color: 'yellow', autoClose: 8000 });
  // The picker caches the catalogue; refresh it so a provider whose breaker
  // just opened greys out instead of staying selectable.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(MODEL_AVAILABILITY_CHANGED_EVENT));
  }
}

export function handleCreditsUpdated(data: WsPayload, ctx: WsHandlerContext): void {
  if (data.settlementPending) {
    ctx.addLog('info', 'Your credit charge is still being confirmed. Check Usage for the final amount.');
  }
  if (Number.isSafeInteger(data.creditsCharged) && data.creditsCharged >= 0) {
    ctx.setBuildCreditsSpent(data.creditsCharged);
  }
  ctx.setCreditBalance(prev => ({
    creditsRemaining: data.creditsRemaining ?? prev?.creditsRemaining ?? 0,
    planName: prev?.planName ?? 'Free',
  }));
  if (data.creditsCharged) {
    ctx.addLog('info', `${data.creditsCharged} credits used — ${data.creditsRemaining} remaining`);
  }
}

export function handleCreditsProgress(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setBuildCreditsSpent(Number.isSafeInteger(data.creditsSpent) && data.creditsSpent >= 0 ? data.creditsSpent : 0);
}

export function handleNarrationStart(_data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setStreamingNarration('');
}

export function handleNarrationDelta(data: WsPayload, ctx: WsHandlerContext): void {
  if (data.text) {
    ctx.setStreamingNarration(prev => prev + data.text);
  }
}

export function handleNarration(data: WsPayload, ctx: WsHandlerContext): void {
  if (data.text) {
    ctx.setStreamingNarration('');
    ctx.setTimelineSubtitle(prev => prev || data.text);
    ctx.setLatestNarration(data.text);
    ctx.addLog('info', data.text, undefined, 'narration');
  }
}

export function handleAutoFixStarted(data: WsPayload, ctx: WsHandlerContext): void {
  const count = data.errorCount || 0;
  ctx.setIsGenerating(true);
  ctx.setCurrentProgressStep(`Found ${count} runtime error${count !== 1 ? 's' : ''} in preview — auto-fixing...`);
  ctx.addLog('info', `Auto-fix: ${count} browser error${count !== 1 ? 's' : ''} detected, repairing automatically`);
}

export function handleRepairStarted(data: WsPayload, ctx: WsHandlerContext): void {
  const issueCount = data.issues?.length || 0;
  const issueLabel = `${issueCount || 'some'} issue${issueCount !== 1 ? 's' : ''}`;
  const isDeterministic = data.repairKind === 'deterministic';
  const repairModel = data.repairModel === 'deepseek-v4-pro'
    ? 'DeepSeek V4 Pro'
    : 'The repair model';
  ctx.setCurrentProgressStep(isDeterministic
    ? `Applying a targeted platform fix for ${issueLabel}...`
    : `${repairModel} is repairing ${issueLabel}...`);
  ctx.setProgressSteps(prev => [...prev, `Auto-fixing: ${(data.issues || []).slice(0, 2).join(', ')}`]);
  ctx.addLog('info', isDeterministic
    ? 'Targeted platform fix started'
    : `${repairModel} repair started`);
}

export function handleRepairCompleted(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setProgressSteps(prev => [...prev, `Fixed ${data.filesFixed || 0} file(s)`]);
  ctx.addLog('info', `Repair attempt ${data.attempt} completed — ${data.filesFixed || 0} file(s) fixed`);
}

export function handleSanitized(data: WsPayload, _ctx: WsHandlerContext): void {
  const count = typeof data.count === 'number' ? data.count : 0;
  if (count <= 0) return;
  const rawTypes = Array.isArray(data.types) ? data.types.filter((t): t is string => typeof t === 'string') : [];
  const types = rawTypes.map((t) => t.replace(/_/g, ' ')).join(', ');
  const plural = count === 1 ? '' : 's';
  notifications.show({
    title: `Removed ${count} secret${plural} from your prompt`,
    message: types
      ? `Detected: ${types}. Use environment variables or a secret manager instead — the AI did not see the raw value.`
      : 'We detected credentials in your prompt and redacted them before sending it to the AI.',
    color: 'yellow',
    autoClose: 8000,
  });
}

export function handleAttachmentAssetsReady(data: WsPayload, _ctx: WsHandlerContext): void {
  const count = Array.isArray(data.assets) ? data.assets.length : 0;
  if (count <= 0) return;
  notifications.show({
    title: count === 1 ? 'Image ready' : 'Images ready',
    message: count === 1
      ? 'The uploaded image is ready inside this project.'
      : `${count} uploaded images are ready inside this project.`,
    color: 'teal',
    autoClose: 3500,
  });
}

export function handlePersistWarning(data: WsPayload, _ctx: WsHandlerContext): void {
  notifications.show({
    title: 'Save Warning',
    message: data.message || 'Failed to save session state',
    color: 'yellow',
    autoClose: 5000,
  });
}

export function handleSessionExpiring(_data: WsPayload, _ctx: WsHandlerContext, websocket: WebSocket): void {
  // Auto-send heartbeat to extend the session
  if (websocket.readyState === WebSocket.OPEN) {
    websocket.send(JSON.stringify({ type: 'heartbeat' }));
  }
}

export function handlePermissionDenied(data: WsPayload, ctx: WsHandlerContext): void {
  const action = typeof data.action === 'string' ? data.action : 'action';
  const reason = typeof data.reason === 'string' && data.reason.trim()
    ? data.reason
    : `Permission denied for ${action}`;

  ctx.addLog('error', reason);
  if (BUILD_TRIGGERING_ACTIONS.has(action)) {
    ctx.setCurrentProgressStep('');
    ctx.setIsGenerating(false);
    ctx.setBuildOutcome('failed');
  }

  notifications.show({
    title: 'Action not allowed',
    message: reason,
    color: 'red',
    autoClose: 5000,
  });
}

/** The sign-in modal copy for a backend auth_required `reason`. */
export function authModalReasonFor(reason: unknown): AuthModalReason {
  if (reason === 'first-build-consumed') return 'first-build-consumed';
  if (reason === 'too-many-failures') return 'too-many-failures';
  return 'generic';
}

export function handleError(data: WsPayload, ctx: WsHandlerContext): void {
  const rawMessage = data.message || data.error || 'Unknown error';
  // A refused "show / keep my change" request is not a build failure.
  if (!data.errorType && handleAttemptRefusal(String(rawMessage), ctx)) return;
  const isQuestionGenerationFailure = typeof rawMessage === 'string'
    && rawMessage.startsWith('Failed to generate question:');

  if (data.errorType === 'build_rejected' || data.errorType === 'build_failed') {
    const outcome = parsePreQueueOutcome(data, true);
    if (outcome) {
      applyPreQueueOutcome(outcome, ctx);
      ctx.addLog('error', outcome.message);
      return;
    }
  }
  if (data.errorType === 'auth_required') {
    const message = data.message || 'Sign in to keep building.';
    // The gate runs before a build starts, so the modal never interrupts
    // work in progress. Every auth_required means the same thing — this
    // request needs an account — and the one workspace has no chat
    // transcript to carry it, so each reason opens the sign-in modal with
    // copy that matches why (product audit B6).
    ctx.setAuthModalReason?.(authModalReasonFor(data.reason));
    ctx.setShowAuthModal(true);
    ctx.addLog('info', message);
    surfaceErrorInChat(message, ctx);
    ctx.setStopCause('auth_required');
    ctx.setStopMessage(message);
    ctx.setCurrentProgressStep('');
    ctx.setIsGenerating(false);
    ctx.setBuildOutcome('aborted');
    return;
  }
  if (data.errorType === 'question_generation_failed') {
    const message = data.message || 'Could not generate the first workspace question. Retry the prompt or choose another model.';
    const detail = typeof data.detail === 'string' && data.detail.trim() ? data.detail : undefined;
    ctx.addLog('error', message, detail);
    ctx.setCurrentProgressStep('');
    ctx.setIsGenerating(false);
    ctx.setBuildOutcome('failed');
    ctx.setStopCause('question-generation-failed');
    ctx.setStopMessage(message);
    notifications.show({
      title: 'Question generation failed',
      message,
      color: 'red',
      autoClose: 7000,
    });
    return;
  }
  if (data.errorType === 'credit_limit') {
    const reason = data.message || 'No credits remaining.';
    ctx.setCreditBlockedReason(reason);
    ctx.setShowCreditBlockedModal(true);
    // Surfaces that render the stopped state from stopMessage (Easy Mode)
    // used to show "The build stopped before it finished." with no path
    // forward (launch T1.1). Say why, and where to fix it.
    ctx.setStopCause('credit_limit');
    ctx.setStopMessage(`${reason} Manage your plan and credits in Settings → Billing.`);
  } else if (data.errorType === 'billing_unavailable') {
    ctx.setStopCause('billing_unavailable');
    ctx.setStopMessage(data.message || 'Billing is temporarily unavailable. Please try again in a moment.');
  }
  // A first-question failure gets the curated copy; everything else surfaces the
  // raw backend message. Only one of the two writes to the chat, so a failure
  // never posts twice.
  if (isQuestionGenerationFailure) {
    ctx.setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last?.role === 'assistant' && !last.content.trim()) {
        return [...prev.slice(0, -1), { ...last, content: FIRST_QUESTION_FAILURE_MESSAGE }];
      }
      return prev;
    });
  } else {
    surfaceErrorInChat(rawMessage, ctx);
  }
  ctx.addLog('error', rawMessage);
  ctx.setCurrentProgressStep('');
  ctx.setIsGenerating(false);
  // Mark the build outcome as failed so the build surface leaves its
  // in-progress state. Without this it stays spinning forever after a
  // backend error event.
  ctx.setBuildOutcome('failed');
}
