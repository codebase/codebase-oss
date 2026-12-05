/**
 * Thinking / scratchpad instructions.
 *
 * The frontend strips <thinking>...</thinking> blocks from displayed chat
 * (web/app/(app)/workspace/hooks/wsHandlers/buildHandlers.ts), so this
 * section tells the model the truth: thinking is a private scratchpad, not
 * a UI affordance the user can expand.
 */
export const THINKING = `## Thinking

For complex tasks, plan before acting. Wrap internal reasoning in <thinking>...</thinking> tags — the platform strips this content before display, so it's a private scratchpad. Skip thinking for obvious edits.`;

export function thinking() {
  return THINKING;
}
