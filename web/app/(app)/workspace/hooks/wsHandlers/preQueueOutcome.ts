import type { Message } from '../../types';
import type { WsHandlerContext, WsPayload } from './types';

/**
 * A build the backend refused or could not queue. It never ran, so there
 * are no files, build log or stored transcript; the backend keeps the prompt
 * and the reason (ws/preQueueOutcome.js) and sends them live and on every
 * session restore. Applying the same outcome twice changes nothing.
 */
export interface PreQueueOutcome {
  id: string;
  status: 'rejected' | 'failed';
  reason: string | null;
  message: string;
  prompt: string;
  activeBuild: { projectUuid: string; appName?: string | null } | null;
}

export const BUILD_REJECTED_STOP_CAUSE = 'build_rejected';
const MESSAGE_PREFIX = 'prequeue-';

export function isPreQueueMessage(message: Pick<Message, 'id'>): boolean {
  return typeof message.id === 'string' && message.id.startsWith(MESSAGE_PREFIX);
}

function activeBuildOf(value: unknown): PreQueueOutcome['activeBuild'] {
  const record = value as { projectUuid?: unknown; appName?: unknown } | null;
  if (!record || typeof record.projectUuid !== 'string' || !record.projectUuid) return null;
  return {
    projectUuid: record.projectUuid,
    appName: typeof record.appName === 'string' ? record.appName : null,
  };
}

/** From a session-restored `preQueueOutcome` or a live `error` event. */
export function parsePreQueueOutcome(data: WsPayload | null | undefined, fromLiveError = false): PreQueueOutcome | null {
  if (!data) return null;
  const id = fromLiveError ? data.outcomeId : data.id;
  if (typeof id !== 'string' || !id) return null;
  const status = fromLiveError
    ? (data.errorType === 'build_rejected' ? 'rejected' : 'failed')
    : (data.status === 'rejected' ? 'rejected' : 'failed');
  const message = typeof data.message === 'string' && data.message.trim()
    ? data.message
    : status === 'rejected' ? 'This build was not started.' : 'This build failed before it started.';
  return {
    id,
    status,
    reason: typeof data.reason === 'string' ? data.reason : null,
    message,
    prompt: typeof data.prompt === 'string' ? data.prompt : '',
    activeBuild: activeBuildOf(data.activeBuild),
  };
}

/**
 * Put the refused turn back in the transcript: the user's prompt (missing
 * after a reload) followed by why it did not run. The prompt is matched by
 * text, so the turn the prompt bar already shows is not doubled.
 */
export function withPreQueueTurn(prev: Message[], outcome: PreQueueOutcome, now = new Date()): Message[] {
  const replyId = `${MESSAGE_PREFIX}${outcome.id}`;
  if (prev.some((message) => message.id === replyId)) return prev;
  const timestamp = now.toISOString();
  let next = prev;
  const prompt = outcome.prompt.trim();
  if (prompt && !prev.some((message) => message.role === 'user' && message.content.trim() === prompt)) {
    next = [...next, { id: `${replyId}-prompt`, role: 'user', content: prompt, timestamp }];
  }
  const last = next[next.length - 1];
  if (last?.role === 'assistant' && !last.content.trim()) {
    // The empty reply bubble handleSend opened for this build.
    return [...next.slice(0, -1), { ...last, id: replyId, content: outcome.message }];
  }
  return [...next, { id: replyId, role: 'assistant', content: outcome.message, timestamp }];
}

export function applyPreQueueOutcome(outcome: PreQueueOutcome, ctx: WsHandlerContext): void {
  ctx.setMessages((prev) => withPreQueueTurn(prev, outcome));
  ctx.setIsGenerating(false);
  ctx.setCurrentProgressStep('');
  ctx.setStopMessage(outcome.message);
  if (outcome.status === 'rejected') {
    // Nothing failed; the build was not admitted. The panel says so and
    // points at the build holding the slot when this backend knows it.
    ctx.setStopCause(BUILD_REJECTED_STOP_CAUSE);
    ctx.setStopActionHref?.(outcome.activeBuild
      ? `/workspace/${encodeURIComponent(outcome.activeBuild.projectUuid)}`
      : null);
    ctx.setBuildOutcome('aborted');
  } else {
    ctx.setStopCause(null);
    ctx.setStopActionHref?.(null);
    ctx.setBuildOutcome('failed');
  }
}
