/**
 * Conversation Manager — History tracking with auto-compaction
 *
 * Tracks the full message history for a conversation and automatically
 * compacts (summarizes) older messages when approaching the context limit.
 *
 * IMPROVEMENT over Codex: Codex uses a single summarization call that
 * condenses everything into one blob. We use a tiered approach:
 *   - Recent messages (configurable) are ALWAYS kept verbatim
 *   - Older messages are summarized into a concise handoff
 *   - System prompt is never touched
 * This means the model always has full fidelity on recent work while
 * keeping total context under control.
 *
 * IMPROVEMENT: Codex estimates tokens by counting ResponseItem fields.
 * We use a tuned chars-per-token ratio with role-aware weighting
 * (tool outputs are denser than natural text).
 */

import { createLogger } from '../lib/logger.js';
import { isChatContextManagerEnabled, trimToolResults } from './chatContextManager.js';

const log = createLogger('ConversationManager');

/**
 * Approximate chars per token. GPT-family models average ~3.5-4 chars/token
 * for English. Tool outputs (code, paths, JSON) are slightly denser.
 */
const CHARS_PER_TOKEN = 3.8;

/**
 * Overhead tokens per message (role, formatting, separators).
 * OpenAI's tokenizer adds ~4 tokens per message for framing.
 */
const PER_MESSAGE_OVERHEAD = 4;

/**
 * How many recent user+assistant exchanges to keep verbatim during compaction.
 * These are never summarized — the model keeps full context on recent work.
 */
const KEEP_RECENT_MESSAGES = 8;

/**
 * Threshold: trigger compaction when estimated tokens exceed this fraction
 * of the context window. Leave room for the next response.
 */
const COMPACTION_THRESHOLD = 0.75;

/**
 * Microcompact (tier 1, modeled on Claude Code's time-based microcompact):
 * before paying for an LLM summarization pass, clear the CONTENT of stale
 * bulky tool results — the single largest, least-useful chunk of a long
 * build's context. Message structure is untouched (every tool_call keeps a
 * matching tool result), so the conversation stays API-valid and the
 * summarizer's input is unchanged in shape.
 *
 * Only results from these tools are cleared — they're re-derivable (the
 * model can re-read / re-run) and routinely huge. Task ops and image-gen
 * results are tiny and load-bearing, so they're never touched.
 */
const MICROCOMPACT_TOOLS = new Set([
  'read_file',
  'list_files',
  'search_files',
  'shell',
  'web_search',
  'web_read',
  'execute',
  'backend_query',
  'write_file',
  'edit_file',
  'multi_edit',
]);

/** Keep this many of the most recent compactable tool results intact. */
const MICROCOMPACT_KEEP_RECENT = 6;

/** Don't bother clearing results smaller than this — no meaningful savings. */
const MICROCOMPACT_MIN_CHARS = 240;

const MICROCOMPACT_CLEARED_MESSAGE =
  '[old tool result cleared to save context — re-run the tool if you need this output again]';

/**
 * The summarization prompt sent to the LLM when compacting history.
 * Modeled after Codex's compact.rs SUMMARIZATION_PROMPT but improved
 * with explicit structure requirements.
 */
const SUMMARIZATION_PROMPT = `You are summarizing a build session on codebase (an AI app builder platform) for handoff to the next turn of the build engine.

Create a structured summary covering:

## Progress
- What has been accomplished so far (completed tasks, created/modified files)
- Key decisions made and why

## Context
- Important file paths and their purposes
- Dependencies, configurations, or constraints discovered
- User preferences or requirements established

## Current State
- What was just done (the most recent changes)
- Any errors encountered and how they were resolved

## Next Steps
- What remains to be done
- Any blockers or open questions

## Decisions
Extract every explicit design/architecture/preference decision as a YAML list. Include choices the user made AND choices you made that the user confirmed or didn't object to. Format:
\`\`\`yaml
decisions:
  - choice: "short description of what was chosen"
    reason: "why — user preference, technical constraint, etc."
    affects:
      - file_or_component_1
      - file_or_component_2
\`\`\`
Only include genuine decisions, not every statement. If there are no clear decisions, omit this section.

Be concise but complete. Include specific file paths, function names, and error messages — the next assistant needs enough detail to continue seamlessly without re-reading files.`;

/**
 * Prefix added before the summary in conversation history.
 */
const SUMMARY_PREFIX = '[Conversation compacted — summary of previous work follows]\n\n';

const READ_FILE_TOOLS = new Set(['read_file']);
const MODIFY_FILE_TOOLS = new Set(['write_file', 'edit_file']);

function normalizeFilePath(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '.') return null;
  return trimmed.replace(/\\/g, '/');
}

function parseToolArgs(toolCall) {
  const raw = toolCall?.function?.arguments;
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function addPath(target, value) {
  const normalized = normalizeFilePath(value);
  if (normalized) target.add(normalized);
}

function extractOpsFromToolCall(toolCall, readFiles, modifiedFiles) {
  const name = toolCall?.function?.name;
  const args = parseToolArgs(toolCall);

  if (READ_FILE_TOOLS.has(name)) {
    addPath(readFiles, args.path);
    return;
  }

  if (MODIFY_FILE_TOOLS.has(name)) {
    addPath(modifiedFiles, args.path);
    return;
  }

  if (name === 'multi_edit' && Array.isArray(args.edits)) {
    for (const edit of args.edits) {
      addPath(modifiedFiles, edit?.path);
    }
  }
}

function sortedUnique(values = []) {
  return Array.from(new Set(Array.from(values).filter(Boolean))).sort();
}

export function extractFileOperationsFromMessages(messages = [], existing = {}) {
  const readFiles = new Set(existing.readFiles || []);
  const modifiedFiles = new Set(existing.modifiedFiles || []);

  for (const message of messages) {
    if (!Array.isArray(message?.tool_calls)) continue;
    for (const toolCall of message.tool_calls) {
      extractOpsFromToolCall(toolCall, readFiles, modifiedFiles);
    }
  }

  return {
    readFiles: sortedUnique(readFiles),
    modifiedFiles: sortedUnique(modifiedFiles),
  };
}

function formatFileOperationSection(details) {
  const readFiles = details?.readFiles || [];
  const modifiedFiles = details?.modifiedFiles || [];
  if (readFiles.length === 0 && modifiedFiles.length === 0) return '';

  const formatList = (items) => (items.length ? items.map((item) => `- ${item}`).join('\n') : '- (none)');
  return [
    '## File Operations',
    'Preserve this structured trail across compactions. It distinguishes source files the agent inspected from files it changed.',
    '',
    '### Read Files',
    formatList(readFiles),
    '',
    '### Modified Files',
    formatList(modifiedFiles),
  ].join('\n');
}

export class ConversationManager {
  /**
   * @param {object} options
   * @param {number} options.contextWindow - Model's context window in tokens
   * @param {number} [options.compactionThreshold=0.75] - Fraction at which to trigger compaction
   * @param {number} [options.keepRecentMessages=8] - Number of recent messages to always keep
   */
  constructor({ contextWindow, compactionThreshold = COMPACTION_THRESHOLD, keepRecentMessages = KEEP_RECENT_MESSAGES }) {
    /** @type {Array<{role: string, content: string, tool_calls?: Array, tool_call_id?: string, name?: string}>} */
    this.messages = [];
    this.contextWindow = contextWindow;
    this.compactionThreshold = compactionThreshold;
    this.keepRecentMessages = keepRecentMessages;

    // Track total tokens used across all compactions (for reporting)
    this.totalInputTokens = 0;
    this.totalOutputTokens = 0;
    this.compactionCount = 0;

    // Persistence tracking for CONVERSATION.md
    this._persistedUpTo = 0;
    this._needsFullRewrite = false;

    // Per-message token estimate cache. Messages are immutable after insertion,
    // so a WeakMap keyed on the message object is safe and GC-friendly.
    // Avoids repeated JSON.stringify of tool_calls/object content on every
    // needsCompaction() check (called each agent turn).
    this._tokenCache = new WeakMap();

    // pi-mono-inspired structured compaction details. These survive repeated
    // compactions so file-operation history does not become lossy prose.
    this._compactionDetails = { readFiles: [], modifiedFiles: [] };
  }

  /**
   * Add the system prompt. Must be called exactly once at the start.
   * @param {string} content - System prompt text
   */
  setSystemPrompt(content) {
    if (this.messages.length > 0 && this.messages[0].role === 'system') {
      this.messages[0] = { role: 'system', content };
    } else {
      this.messages.unshift({ role: 'system', content });
    }
  }

  /**
   * Append a message to the conversation.
   * @param {{role: string, content?: string, tool_calls?: Array, tool_call_id?: string, name?: string}} message
   */
  addMessage(message) {
    this.messages.push(message);
  }

  /**
   * Get all messages (for sending to the LLM).
   * @returns {Array} Copy of the messages array
   */
  getMessages() {
    // Q-14: when CHAT_CONTEXT_MANAGER_ENABLED, run the cheap deterministic
    // tier over the outgoing messages so old tool results shrink before
    // hitting the provider. Summarization (the expensive tier) is still
    // owned by compact() below and fires on a higher threshold.
    if (isChatContextManagerEnabled()) {
      // Budget: half the context window in characters — a rough cap that
      // leaves room for the latest tool call + response. Real tuning can
      // happen once there is production signal on cache hit rates.
      const charBudget = Math.floor((this.contextWindow || 128_000) * 3.8 * 0.5);
      return trimToolResults(this.messages, charBudget);
    }
    return [...this.messages];
  }

  /**
   * Get the number of messages (excluding system prompt).
   * @returns {number}
   */
  get turnCount() {
    return this.messages.filter(m => m.role !== 'system').length;
  }

  /**
   * Estimate token count for a single message.
   * @param {{role: string, content?: string, tool_calls?: Array}} message
   * @returns {number}
   */
  estimateMessageTokens(message) {
    const cached = this._tokenCache.get(message);
    if (cached !== undefined) return cached;

    let chars = 0;

    if (message.content) {
      chars += typeof message.content === 'string'
        ? message.content.length
        : JSON.stringify(message.content).length;
    }

    if (message.tool_calls) {
      chars += JSON.stringify(message.tool_calls).length;
    }

    const tokens = Math.ceil(chars / CHARS_PER_TOKEN) + PER_MESSAGE_OVERHEAD;
    this._tokenCache.set(message, tokens);
    return tokens;
  }

  /**
   * Estimate total token count for all messages.
   * @returns {number}
   */
  estimateTotalTokens() {
    return this.messages.reduce(
      (sum, msg) => sum + this.estimateMessageTokens(msg),
      0,
    );
  }

  /**
   * Check if compaction is needed.
   * @returns {boolean}
   */
  needsCompaction() {
    const estimated = this.estimateTotalTokens();
    const threshold = this.contextWindow * this.compactionThreshold;
    return estimated > threshold;
  }

  /**
   * Close dangling tool calls so the conversation stays API-valid.
   *
   * Several exits leave an assistant tool_calls message committed with no
   * matching tool results — the repetition guard returns before execution,
   * an abort lands mid-tool, a throw escapes the turn. Four loops (primary,
   * zero-tool retry, verify gate, repair) then reuse this same conversation,
   * and a tool_call without a result is a malformed payload: strict
   * providers 400, others silently degrade. Dangling calls only occur at
   * the tail (the loop exits right after committing the assistant message),
   * so appending synthetic results preserves the required adjacency.
   *
   * Idempotent and cheap — call it at every loop exit.
   *
   * @param {string} [note] - Content for the synthetic results.
   * @returns {number} How many synthetic results were appended.
   */
  closeDanglingToolCalls(note = '[interrupted — this tool call did not run. Re-issue it if still needed.]') {
    // Find the last assistant message carrying tool_calls.
    let lastAssistantIdx = -1;
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0) {
        lastAssistantIdx = i;
        break;
      }
      // Stop at the previous assistant message — older turns are settled.
      if (m.role === 'assistant') return 0;
    }
    if (lastAssistantIdx === -1) return 0;

    const answered = new Set();
    for (let i = lastAssistantIdx + 1; i < this.messages.length; i++) {
      if (this.messages[i].role === 'tool' && this.messages[i].tool_call_id) {
        answered.add(this.messages[i].tool_call_id);
      }
    }

    let added = 0;
    for (const tc of this.messages[lastAssistantIdx].tool_calls) {
      if (!tc?.id || answered.has(tc.id)) continue;
      this.addMessage({
        role: 'tool',
        tool_call_id: tc.id,
        _toolName: tc.function?.name,
        content: note,
      });
      added++;
    }
    if (added > 0) {
      log.warn('Closed dangling tool calls', { added, note });
    }
    return added;
  }

  /**
   * Tier-1 compaction: clear the content of stale bulky tool results without
   * an LLM call. Run when needsCompaction() trips, BEFORE compact() — if this
   * frees enough, the expensive (and lossy) summarization pass is skipped.
   *
   * Replaces message objects rather than mutating them so the WeakMap token
   * cache re-estimates naturally. CONVERSATION.md keeps the original content
   * (already persisted) — only the in-memory context is elided.
   *
   * @returns {{cleared: number, charsSaved: number}}
   */
  microcompact() {
    // Map tool_call_id → tool name from assistant messages, so results can be
    // classified even though tool messages don't always carry a name field.
    const idToName = new Map();
    for (const msg of this.messages) {
      if (msg.role === 'assistant' && Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          if (tc?.id && tc?.function?.name) idToName.set(tc.id, tc.function.name);
        }
      }
    }

    // Candidates: compactable tool results outside the protected recent tail,
    // big enough to be worth clearing.
    const protectedFrom = Math.max(0, this.messages.length - this.keepRecentMessages);
    const candidates = [];
    for (let i = 0; i < protectedFrom; i++) {
      const msg = this.messages[i];
      if (msg.role !== 'tool' || typeof msg.content !== 'string') continue;
      if (msg.content === MICROCOMPACT_CLEARED_MESSAGE) continue;
      if (msg.content.length < MICROCOMPACT_MIN_CHARS) continue;
      const name = msg._toolName || msg.name || idToName.get(msg.tool_call_id);
      if (!name || !MICROCOMPACT_TOOLS.has(name)) continue;
      candidates.push(i);
    }

    // Keep the most recent N compactable results intact (floor matters:
    // clearing everything would leave the model with zero working output).
    const toClear = candidates.slice(0, Math.max(0, candidates.length - MICROCOMPACT_KEEP_RECENT));
    let charsSaved = 0;
    for (const i of toClear) {
      const msg = this.messages[i];
      charsSaved += msg.content.length - MICROCOMPACT_CLEARED_MESSAGE.length;
      this.messages[i] = { ...msg, content: MICROCOMPACT_CLEARED_MESSAGE };
    }

    if (toClear.length > 0) {
      log.info('Microcompacted stale tool results', {
        cleared: toClear.length,
        kept: candidates.length - toClear.length,
        charsSaved,
        estimatedTokensAfter: this.estimateTotalTokens(),
      });
    }
    return { cleared: toClear.length, charsSaved };
  }

  /**
   * Update token usage stats (from LLM response).
   * @param {object} usage - { prompt_tokens, completion_tokens }
   */
  recordUsage(usage) {
    if (usage?.prompt_tokens) this.totalInputTokens += usage.prompt_tokens;
    if (usage?.completion_tokens) this.totalOutputTokens += usage.completion_tokens;
  }

  /**
   * Compact the conversation by summarizing older messages.
   *
   * This calls the LLM to produce a summary, then replaces old messages
   * with the summary while keeping recent messages verbatim.
   *
   * @param {function} llmCall - async function({ messages }) => string
   *   Takes a messages array, returns the assistant's response text.
   *   This is the raw LLM call (non-streaming, no tools).
   * @param {object} [opts]
   * @param {string} [opts.existingState] - Already-persisted project state
   *   (decisions, file manifest, architecture graph). When provided, the
   *   summarization prompt tells the LLM what's already captured so it
   *   doesn't repeat it, making summaries ~30-50% smaller.
   * @returns {Promise<boolean>} true if compaction happened
   */
  async compact(llmCall, opts = {}) {
    const systemMsg = this.messages[0]?.role === 'system' ? this.messages[0] : null;
    const nonSystemMessages = systemMsg ? this.messages.slice(1) : [...this.messages];

    // Not enough to compact
    if (nonSystemMessages.length <= this.keepRecentMessages + 2) {
      log.debug('Skipping compaction — not enough messages', {
        count: nonSystemMessages.length,
        threshold: this.keepRecentMessages + 2,
      });
      return false;
    }

    // Split: older messages to summarize, recent to keep. Snap the boundary
    // backwards past any leading `tool` messages — a count-based split lands
    // inside a tool block whenever a turn's tool-result count doesn't divide
    // the window, and a `tool` message with no preceding assistant
    // tool_calls is a hard 400 on OpenAI and Anthropic alike (audit C1; the
    // mirror case is what closeDanglingToolCalls exists for).
    let keepStart = nonSystemMessages.length - this.keepRecentMessages;
    while (keepStart > 0 && nonSystemMessages[keepStart]?.role === 'tool') {
      keepStart -= 1;
    }
    const toSummarize = nonSystemMessages.slice(0, keepStart);
    const toKeep = nonSystemMessages.slice(keepStart);
    const compactionDetails = extractFileOperationsFromMessages(toSummarize, this._compactionDetails);
    const fileOperationSection = formatFileOperationSection(compactionDetails);

    log.info('Compacting conversation', {
      summarizing: toSummarize.length,
      keeping: toKeep.length,
      estimatedTokensBefore: this.estimateTotalTokens(),
      readFiles: compactionDetails.readFiles.length,
      modifiedFiles: compactionDetails.modifiedFiles.length,
    });

    try {
      // Format messages for summarization
      const formattedHistory = toSummarize.map(msg => {
        const role = msg.role.toUpperCase();
        if (msg.tool_calls) {
          const calls = msg.tool_calls
            .map(tc => {
              // Streaming paths can carry arguments as an object; assuming a
              // string threw here, the catch swallowed it, and compaction
              // silently never ran again (audit C1).
              const rawArgs = tc.function.arguments;
              const argText = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {});
              return `  ${tc.function.name}(${argText.slice(0, 200)})`;
            })
            .join('\n');
          return `[${role}] Tool calls:\n${calls}`;
        }
        if (msg.role === 'tool') {
          const content = (msg.content || '').slice(0, 500);
          return `[TOOL RESULT] ${msg._toolName || msg.name || 'unknown'}:\n${content}`;
        }
        return `[${role}] ${(msg.content || '').slice(0, 1000)}`;
      }).join('\n\n');

      // Call LLM for summarization.
      // When existing project state is available, tell the LLM what's already
      // captured so it focuses on new information only.
      let userContent = `Here is the conversation history to summarize:\n\n${formattedHistory}`;
      if (fileOperationSection) {
        userContent += `\n\nStructured file-operation trail to preserve:\n\n${fileOperationSection}`;
      }
      if (opts.existingState) {
        userContent = `The following project state is ALREADY persisted and does NOT need to be repeated in your summary. Focus on what changed since this was last written, new decisions not yet listed, and any issues or gotchas discovered during this session.\n\n--- ALREADY CAPTURED ---\n${opts.existingState}\n--- END ALREADY CAPTURED ---\n\n${userContent}`;
      }

      const summary = await llmCall({
        messages: [
          { role: 'system', content: SUMMARIZATION_PROMPT },
          { role: 'user', content: userContent },
        ],
      });

      // Extract structured decisions from the summary before stripping the
      // YAML block. Decisions survive compaction via metadata persistence.
      const extracted = extractDecisions(summary);
      if (extracted.length > 0) {
        this._lastExtractedDecisions = extracted;
        log.info('Extracted decisions from compaction', { count: extracted.length });
      }

      // Strip the decisions YAML block from the summary injected into
      // conversation — the structured data goes to metadata instead.
      const cleanSummary = summary
        .replace(/```yaml\s*\n\s*decisions:[\s\S]*?```/g, '')
        .replace(/## Decisions\s*\n/g, '')
        .trim();
      const compactedContent = [cleanSummary, fileOperationSection].filter(Boolean).join('\n\n');

      // Rebuild conversation: system + summary + recent
      this.messages = [
        ...(systemMsg ? [systemMsg] : []),
        { role: 'user', content: SUMMARY_PREFIX + compactedContent },
        { role: 'assistant', content: 'I have the context from our previous conversation. Continuing from where we left off.' },
        ...toKeep,
      ];

      this._compactionDetails = compactionDetails;
      this.compactionCount++;
      this._needsFullRewrite = true;
      this._persistedUpTo = 0; // All messages need rewriting after compaction

      log.info('Compaction complete', {
        compactionCount: this.compactionCount,
        estimatedTokensAfter: this.estimateTotalTokens(),
        summarizedMessages: toSummarize.length,
        decisionsExtracted: extracted.length,
        readFiles: compactionDetails.readFiles.length,
        modifiedFiles: compactionDetails.modifiedFiles.length,
      });

      return true;

    } catch (err) {
      log.error('Compaction failed — continuing with full history', {
        error: err.message,
      });
      // Don't crash — just continue with the un-compacted history.
      // The next turn might still work if we're not quite at the limit.
      return false;
    }
  }

  /**
   * Bulk-load messages from a persisted file (replaces current messages).
   * @param {Array} messages - Messages parsed from CONVERSATION.md
   */
  importMessages(messages) {
    this.messages = [...messages];
    log.info('Imported messages from file', { count: messages.length });
  }

  /**
   * Get messages that haven't been persisted to disk yet.
   * @returns {Array}
   */
  getUnpersistedMessages() {
    return this.messages.slice(this._persistedUpTo);
  }

  /**
   * Mark all current messages as persisted.
   */
  markAllPersisted() {
    this._persistedUpTo = this.messages.length;
  }

  /**
   * Get decisions extracted during the last compaction cycle.
   * Returns [] if no compaction has happened or no decisions were found.
   * Caller should persist these to metadata and clear with consumeExtractedDecisions().
   * @returns {Array<{choice: string, reason: string, affects?: string[]}>}
   */
  getExtractedDecisions() {
    return this._lastExtractedDecisions || [];
  }

  /**
   * Consume and clear extracted decisions (after persisting to metadata).
   * @returns {Array}
   */
  consumeExtractedDecisions() {
    const decisions = this._lastExtractedDecisions || [];
    this._lastExtractedDecisions = [];
    return decisions;
  }

  /**
   * Get structured file-operation details preserved across compactions.
   * @returns {{readFiles: string[], modifiedFiles: string[]}}
   */
  getCompactionDetails() {
    return {
      readFiles: [...(this._compactionDetails?.readFiles || [])],
      modifiedFiles: [...(this._compactionDetails?.modifiedFiles || [])],
    };
  }

  /**
   * Restore structured compaction details from a durable checkpoint.
   * @param {{readFiles?: string[], modifiedFiles?: string[]}} details
   */
  importCompactionDetails(details = {}) {
    this._compactionDetails = {
      readFiles: sortedUnique(details.readFiles || []),
      modifiedFiles: sortedUnique(details.modifiedFiles || []),
    };
  }

  /**
   * Get a status snapshot for logging/reporting.
   * @returns {object}
   */
  getStats() {
    return {
      messageCount: this.messages.length,
      estimatedTokens: this.estimateTotalTokens(),
      contextWindow: this.contextWindow,
      utilization: (this.estimateTotalTokens() / this.contextWindow * 100).toFixed(1) + '%',
      compactionCount: this.compactionCount,
      totalInputTokens: this.totalInputTokens,
      totalOutputTokens: this.totalOutputTokens,
    };
  }
}

/**
 * Extract structured decisions from an LLM-generated compaction summary.
 *
 * The summarization prompt asks the LLM to emit a ```yaml decisions: ... ```
 * block. This parser is intentionally lenient — if the LLM formats it
 * slightly differently, we still try to extract useful entries.
 *
 * @param {string} summary - Full compaction summary text
 * @returns {Array<{choice: string, reason: string, affects?: string[]}>}
 */
export function extractDecisions(summary) {
  if (!summary) return [];

  // Try to find a yaml decisions block.
  // Lenient fence matching: allow trailing whitespace, optional language tag,
  // and flexible whitespace around `decisions:`.
  const yamlMatch = summary.match(/```\s*yaml?\s*\n\s*decisions:\s*\n([\s\S]*?)```/);
  if (!yamlMatch) {
    return extractDecisionsFromBullets(summary);
  }

  const yamlBody = yamlMatch[1];
  const decisions = [];

  // Match each `- choice:` entry. Handles:
  //   - choice: "quoted value"
  //   - choice: unquoted value
  //   – choice: en-dash bullet (some LLMs emit this)
  const entryRegex = /[-–−]\s*choice:\s*"?([^"\n]+?)"?\s*$/gm;
  let entryMatch;
  const entryStarts = [];
  while ((entryMatch = entryRegex.exec(yamlBody)) !== null) {
    entryStarts.push({ index: entryMatch.index, choice: entryMatch[1].trim() });
  }

  for (let i = 0; i < entryStarts.length; i++) {
    const start = entryStarts[i].index;
    const end = i + 1 < entryStarts.length ? entryStarts[i + 1].index : yamlBody.length;
    const block = yamlBody.slice(start, end);

    // Reason: capture everything after `reason:` up to newline.
    // Handle both quoted ("reason") and unquoted (reason) values.
    const reasonMatch = block.match(/reason:\s*"([^"]+)"/);
    const reasonUnquoted = !reasonMatch && block.match(/reason:\s*([^\n]+)/);
    const reason = reasonMatch
      ? reasonMatch[1].trim()
      : reasonUnquoted ? reasonUnquoted[1].trim() : 'not specified';

    const affectsMatch = block.match(/affects:\s*\n((?:\s+[-–−]\s+[^\n]+\n?)*)/);

    const decision = { choice: entryStarts[i].choice, reason };
    if (affectsMatch) {
      decision.affects = affectsMatch[1]
        .split('\n')
        .map(line => line.replace(/^\s*[-–−]\s*/, '').trim())
        .filter(Boolean);
    }
    decisions.push(decision);
  }

  return decisions;
}

/**
 * Fallback extractor: find decisions formatted as markdown bullets.
 * Handles patterns like:
 *   - **Chose X** — reason Y
 *   - Chose X - reason Y
 *   - **No modals** – user prefers slide-over panels
 */
function extractDecisionsFromBullets(summary) {
  const decisions = [];
  const section = summary.match(/## Decisions\s*\n([\s\S]*?)(?=\n##|$)/);
  if (!section) return decisions;

  const lines = section[1].split('\n');
  for (const line of lines) {
    // Match: bullet, optional bold, text, SEPARATOR, reason.
    // Separator is em-dash (—), en-dash (–), or spaced hyphen ( - ).
    // Must use space-bounded patterns to avoid matching hyphens inside words
    // like "server-side".
    const bullet = line.match(/^\s*[-–−*]\s+\*{0,2}(.+?)\*{0,2}\s+(?:—|–|−|\s-\s)\s*(.+)/);
    if (bullet) {
      decisions.push({
        choice: bullet[1].trim().replace(/^\*\*|\*\*$/g, ''),
        reason: bullet[2].trim(),
      });
    }
  }
  return decisions;
}
