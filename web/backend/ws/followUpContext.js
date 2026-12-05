const MAX_FOLLOW_UPS = 8;
const MAX_CHAT_TURNS = 20;
export const FOLLOW_UP_CONTEXT_BUDGET_CHARS = 12_000;

function formatFollowUp(entry) {
  const prompt = String(entry?.prompt || '').trim();
  if (!prompt) return '';
  const summary = String(entry?.summary || '').trim();
  return `- User: "${prompt}"${summary ? `\n  Result: ${summary}` : ''}`;
}

function formatChatTurn(entry) {
  if (entry?.role !== 'user' && entry?.role !== 'assistant') return '';
  const content = String(entry?.content || '').trim();
  if (!content) return '';
  return `**${entry.role === 'user' ? 'User' : 'Assistant'}:** ${content}`;
}

function truncateMiddle(value, budget) {
  if (value.length <= budget) return value;
  if (budget <= 0) return '';
  const marker = '\n...[older context trimmed]...\n';
  if (budget <= marker.length + 2) return value.slice(-budget);
  const remaining = budget - marker.length;
  const head = Math.floor(remaining * 0.35);
  return `${value.slice(0, head)}${marker}${value.slice(-(remaining - head))}`;
}

function keepNewestWithinBudget(items, budget) {
  const kept = [];
  let used = 0;

  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    const separatorCost = kept.length > 0 ? 2 : 0;
    const remaining = budget - used - separatorCost;
    if (remaining <= 0) break;
    const bounded = truncateMiddle(item, remaining);
    if (!bounded) break;
    kept.unshift(bounded);
    used += bounded.length + separatorCost;
    if (bounded.length < item.length) break;
  }

  return kept;
}

/**
 * Build bounded follow-up context from customer-facing durable state only.
 * Agent tool transcripts remain in CONVERSATION.md for recovery/debugging,
 * but are not conversation context for a later customer edit.
 */
export function buildFollowUpConversationContext(session, budgetChars = FOLLOW_UP_CONTEXT_BUDGET_CHARS) {
  const budget = Number.isFinite(budgetChars) && budgetChars > 0
    ? Math.floor(budgetChars)
    : FOLLOW_UP_CONTEXT_BUDGET_CHARS;

  const followUps = (session?.followUpHistory || [])
    .slice(-MAX_FOLLOW_UPS)
    .map(formatFollowUp)
    .filter(Boolean);
  const chatTurns = (session?.chatHistory || [])
    .slice(-MAX_CHAT_TURNS)
    .map(formatChatTurn)
    .filter(Boolean);

  const candidates = [];
  if (followUps.length > 0) {
    candidates.push(`## Recent build changes\n${followUps.join('\n')}`);
  }
  if (chatTurns.length > 0) {
    candidates.push(`## Recent conversation\n${chatTurns.join('\n\n')}`);
  }

  const kept = keepNewestWithinBudget(candidates, Math.max(0, budget - 2));
  return kept.length > 0 ? `\n${kept.join('\n\n')}\n` : '';
}
