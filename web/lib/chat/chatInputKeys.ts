/**
 * Keyboard-event → action resolver for the chat input.
 *
 * Separating the decision from the React handler lets us cover every
 * branch without jsdom: the component just consumes whatever action
 * comes back.
 *
 * Reference: .settings/features/feature-chat-enhancements.md §5 (Phase 3)
 */

export interface KeyEventShape {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

export interface ChatInputKeyContext {
  /** Current input value. */
  value: string;
  /** Whether the slash-palette is currently open. */
  paletteOpen: boolean;
  /** The last message the user successfully sent, if any. */
  lastSentMessage: string | null;
}

export type ChatInputAction =
  | { type: 'open-palette' }
  | { type: 'recall'; message: string };

/**
 * Given a keyboard event and input context, return the action the chat
 * input should take. Returns null when the key should fall through to
 * default browser/component behavior.
 */
export function resolveKeyAction(
  event: KeyEventShape,
  ctx: ChatInputKeyContext,
): ChatInputAction | null {
  // Cmd+K / Ctrl+K — open palette
  if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
    return { type: 'open-palette' };
  }

  // ArrowUp on empty input — recall last sent message
  if (
    event.key === 'ArrowUp'
    && !event.metaKey && !event.ctrlKey && !event.shiftKey
    && ctx.value === ''
    && !ctx.paletteOpen
    && ctx.lastSentMessage
  ) {
    return { type: 'recall', message: ctx.lastSentMessage };
  }

  return null;
}
