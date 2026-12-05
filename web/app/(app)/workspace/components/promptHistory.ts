import type { Message } from '../types';

export interface PromptHistoryEntry {
  id: string;
  prompt: string;
  timestamp: string;
  /** The first non-empty reply to this prompt, trimmed for a one-glance list. */
  outcome: string | null;
}

const OUTCOME_MAX_CHARS = 220;

/**
 * The session's prompts, newest first, each with what came back. The one
 * workspace has no chat transcript, so this is how a returning user sees
 * what they already asked for. Built only from the restored session
 * messages; nothing is fetched.
 */
export function promptHistory(messages: readonly Message[]): PromptHistoryEntry[] {
  const entries: PromptHistoryEntry[] = [];
  let current: PromptHistoryEntry | null = null;
  for (const message of messages) {
    if (message.role === 'user') {
      const prompt = message.content.trim();
      if (!prompt) { current = null; continue; }
      current = { id: message.id, prompt, timestamp: message.timestamp, outcome: null };
      entries.push(current);
      continue;
    }
    if (current && current.outcome === null) {
      const reply = message.content.trim().replace(/\s+/g, ' ');
      if (reply) {
        current.outcome = reply.length > OUTCOME_MAX_CHARS ? `${reply.slice(0, OUTCOME_MAX_CHARS - 1)}…` : reply;
      }
    }
  }
  return entries.reverse();
}
