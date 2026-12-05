import type { BuildOutcome } from '../types';

/**
 * What the failure panel says and offers for a terminal build. The cause
 * comes from the backend (`stopped.cause`, `error.errorType`) and the
 * outcome from the terminal event; together they pick one explanation and
 * one primary action, so a stopped build is never just "BUILD STOPPED".
 *
 * Keys are relative to `easy.failure` in the message bundles.
 */
export type BuildFailureKind =
  | 'user-cancelled'
  | 'idle-timeout'
  | 'build-timeout'
  | 'build-deadline'
  | 'budget-exceeded'
  | 'fallback-budget-exceeded'
  | 'key-budget-exhausted'
  | 'question-generation-failed'
  | 'auth-required'
  | 'credit-limit'
  | 'billing-unavailable'
  | 'build-rejected'
  | 'qa-failed'
  | 'rolled-back'
  | 'generic';

export type BuildFailureAction = 'retry' | 'sign-in' | 'add-credits';

export interface BuildFailureCopy {
  kind: BuildFailureKind;
  /** `easy.failure.<kind>.title` */
  titleKey: string;
  /** `easy.failure.<kind>.body` */
  bodyKey: string;
  primary: BuildFailureAction;
  /** Download logs / contact support make sense only when something broke. */
  offerSupport: boolean;
}

/**
 * `budget-exceeded` covers two caps: the per-build safety cap, and the spend
 * limit on the backup provider used when the main one is down. Only the
 * message tells them apart.
 */
const FALLBACK_BUDGET_RE = /\bbackup (?:provider|model)\b/i;

export function buildFailureKind(
  outcome: BuildOutcome,
  stopCause: string | null,
  stopMessage: string | null = null,
): BuildFailureKind {
  switch (stopCause) {
    case 'budget-exceeded':
      return stopMessage && FALLBACK_BUDGET_RE.test(stopMessage) ? 'fallback-budget-exceeded' : 'budget-exceeded';
    case 'user-cancelled':
    case 'key-budget-exhausted':
    case 'idle-timeout':
    case 'build-timeout':
    case 'build-deadline':
    case 'question-generation-failed':
      return stopCause;
    case 'auth_required':
      return 'auth-required';
    case 'credit_limit':
      return 'credit-limit';
    case 'billing_unavailable':
      return 'billing-unavailable';
    case 'build_rejected':
      return 'build-rejected';
    default:
      break;
  }
  if (outcome === 'qa-failed') return 'qa-failed';
  if (outcome === 'rolled-back') return 'rolled-back';
  return 'generic';
}

export function buildFailureCopy(
  outcome: BuildOutcome,
  stopCause: string | null,
  stopMessage: string | null = null,
): BuildFailureCopy {
  const kind = buildFailureKind(outcome, stopCause, stopMessage);
  const primary: BuildFailureAction = kind === 'auth-required'
    ? 'sign-in'
    : kind === 'credit-limit' ? 'add-credits' : 'retry';
  // A refused build never ran, and a stop the owner set up (Stop, a key's
  // credit limit) is not a fault: there are no logs to send and nothing broke.
  const offerSupport = !['user-cancelled', 'key-budget-exhausted', 'auth-required', 'credit-limit', 'build-rejected'].includes(kind);
  return {
    kind,
    titleKey: `${kind}.title`,
    bodyKey: `${kind}.body`,
    primary,
    offerSupport,
  };
}

/**
 * The backend's own sentence is worth showing under ours only when it adds
 * something: not when it is empty, and not when it is one of the handler's
 * generic fallbacks that just restate the title.
 */
const GENERIC_STOP_MESSAGES = new Set([
  'Build stopped by user',
  'Build stopped by user.',
  'Build stopped before completion.',
  'Build stopped after several minutes without model or tool activity.',
  'Build stopped after hitting the build timeout.',
  'Build stopped after hitting the safety budget.',
]);

const DEADLINE_MESSAGE_RE = /^The build reached its \d+ minute limit\.?$/;

export function buildFailureDetail(stopMessage: string | null): string | null {
  const message = stopMessage?.trim();
  if (!message || GENERIC_STOP_MESSAGES.has(message) || DEADLINE_MESSAGE_RE.test(message)) return null;
  return message;
}

/**
 * The prompt bar is cleared on submit. When that build fails, put the prompt
 * back so the user can retry or edit it — unless they have already started
 * typing something else.
 */
export function promptAfterFailure(current: string, lastSubmitted: string | null): string {
  if (current.trim()) return current;
  return lastSubmitted ?? current;
}

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;

/** Plain-text log a user can attach to a support request. */
export function buildFailureLogText(
  stopCause: string | null,
  stopMessage: string | null,
  buildLog: ReadonlyArray<{ time: string; type: string; status?: string; text: string; detail?: string }>,
): string {
  const strip = (value: string) => value.replace(ANSI_RE, '');
  return [
    `stopCause: ${stopCause ?? 'unknown'}`,
    `stopMessage: ${stopMessage ?? ''}`,
    '',
    'buildLog:',
    ...buildLog.map((entry) => {
      const detail = entry.detail ? ` ${strip(entry.detail)}` : '';
      return `[${entry.time}] ${entry.type}${entry.status ? `:${entry.status}` : ''} ${strip(entry.text)}${detail}`;
    }),
  ].join('\n');
}

/** The most recent prompt the user sent, for retrying a build that never ran. */
export function lastUserPrompt(messages: ReadonlyArray<{ role: string; content: string }>): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role === 'user' && message.content.trim()) return message.content;
  }
  return null;
}
