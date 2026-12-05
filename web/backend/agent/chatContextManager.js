/**
 * ChatContextManager — Q-14
 *
 * Lightweight, deterministic context-budget manager. Wraps (does not replace)
 * the existing ConversationManager which owns LLM-based summarization. The
 * cheap tier here is trimToolResults(messages, max), which shrinks old
 * tool-result bodies before the expensive summarization ever runs.
 */

/** Sentinel body used in place of a trimmed tool_result. */
export const TRIM_PLACEHOLDER = (n) => `[trimmed ${n} chars]`;

function serializeContent(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  try {
    return JSON.stringify(content);
  } catch {
    return String(content);
  }
}

/**
 * Replace bodies of old `tool` messages with `[trimmed N chars]` once the
 * combined tool-result body size exceeds maxChars. Walks oldest-first; stops
 * when remaining (un-trimmed) tool bodies fit under maxChars. Preserves
 * ordering, tool_call_id, role, and message object identity (new objects
 * returned). Non-tool messages are untouched.
 *
 * @param {Array} messages
 * @param {number} maxChars — budget for combined tool_result bodies
 * @returns {Array} new message array
 */
export function trimToolResults(messages, maxChars) {
  if (!Array.isArray(messages)) return [];
  if (!Number.isFinite(maxChars) || maxChars < 0) return messages.slice();

  const isToolResult = (m) => m && m.role === 'tool';
  // Oldest-first indices of tool messages
  const toolIndices = [];
  for (let i = 0; i < messages.length; i++) {
    if (isToolResult(messages[i])) toolIndices.push(i);
  }

  const out = messages.map((m) => ({ ...m }));
  // Compute current combined size
  const sizeOf = (m) => serializeContent(m.content).length;
  let combined = toolIndices.reduce((s, i) => s + sizeOf(out[i]), 0);

  // Trim oldest tool results first until under budget, never trimming the
  // most recent tool result (agents usually need the last one verbatim).
  for (let k = 0; k < toolIndices.length - 1 && combined > maxChars; k++) {
    const idx = toolIndices[k];
    const orig = out[idx];
    const body = serializeContent(orig.content);
    if (body.startsWith('[trimmed ')) continue; // already trimmed
    const placeholder = TRIM_PLACEHOLDER(body.length);
    out[idx] = { ...orig, content: placeholder };
    combined = combined - body.length + placeholder.length;
  }
  return out;
}

/**
 * Feature flag. Disabled by default — integrations should check this before
 * reshaping prompt history. Keeps this module a no-op until opted in.
 */
export function isChatContextManagerEnabled() {
  return flag('CHAT_CONTEXT_MANAGER_ENABLED', false);
}

// ─── Tiered context preparation + relevant-files injection ──────────
// Builds on the pure helpers above. Adds the per-session state (file
// touch tracking, assistant-message cache) the spec's Tier 0 injector
// needs, plus a hysteresis-based Tier 1 truncator that drops old
// non-system messages before the expensive LLM summarization in
// ConversationManager.compact() ever runs.

import fs from 'fs/promises';
import path from 'path';
import { flag } from '../lib/env.js';

export const MAX_CONTEXT_CHARS = 180_000;        // ~45k tokens
export const MIN_CONTEXT_CHARS = 120_000;        // hysteresis target
export const MAX_RELEVANT_FILES_CHARS = 40_000;  // ~10k tokens
export const MAX_RELEVANT_FILES_COUNT = 16;
const PREWARM_PATHS = ['package.json', 'tsconfig.json', 'README.md'];

export class ChatContextManager {
  constructor(session) {
    this.session = session;
    this.assistantMessageCache = new WeakMap();
    this.messageIndex = -1;
  }

  reset() {
    this.assistantMessageCache = new WeakMap();
    this.messageIndex = -1;
  }

  /**
   * Tier 1 — deterministic truncation with hysteresis. Returns the
   * (possibly trimmed) message array plus a flag telling the caller
   * whether Tier 2 (LLM summary) is still needed.
   */
  prepareContext(messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
      return { messages: messages ?? [], tier: 0, collapsed: false, overBudgetAfterTier1: false };
    }

    const totalChars = this._estimateTotalChars(messages);
    if (totalChars <= MAX_CONTEXT_CHARS) {
      return { messages, tier: 0, collapsed: false, overBudgetAfterTier1: false };
    }

    this.messageIndex = this._messageCutoff(messages, MIN_CONTEXT_CHARS);
    const collapsed = this._collapseMessages(messages);
    const remaining = this._estimateTotalChars(collapsed);

    return {
      messages: collapsed,
      tier: 1,
      collapsed: true,
      overBudgetAfterTier1: remaining > MAX_CONTEXT_CHARS,
    };
  }

  /**
   * Build a synthetic user message carrying the current contents of the
   * most-recently-touched files. Null when nothing is known or when a
   * prior message already carries a <context_files> block.
   */
  async buildRelevantFilesMessage(messages) {
    if (!this._shouldSendRelevantFiles(messages)) return null;

    const lastUsed = new Map();
    for (const p of PREWARM_PATHS) lastUsed.set(p, 0);

    let counter = 0;
    for (const msg of messages) {
      const parsed = this._parsedAssistantMessage(msg);
      if (parsed) {
        for (const [filePath, ts] of parsed.filesTouched) {
          lastUsed.set(filePath, Math.max(lastUsed.get(filePath) ?? 0, ts ?? counter));
        }
      }
      counter++;
    }
    if (this.session?.fileCache instanceof Map) {
      for (const [p, entry] of this.session.fileCache) {
        lastUsed.set(p, Math.max(lastUsed.get(p) ?? 0, entry?.mtime ?? 0));
      }
    }
    if (this.session?.userWrites instanceof Map) {
      for (const [p, ts] of this.session.userWrites) {
        lastUsed.set(p, Math.max(lastUsed.get(p) ?? 0, ts));
      }
    }

    const sorted = [...lastUsed.entries()].sort((a, b) => b[1] - a[1]);
    const blocks = [];
    let bytes = 0;
    for (const [filePath] of sorted) {
      if (bytes > MAX_RELEVANT_FILES_CHARS) break;
      if (blocks.length >= MAX_RELEVANT_FILES_COUNT) break;
      const content = await this._readFile(filePath);
      if (content == null) continue;
      const block = `<file path="${filePath}">\n${content}\n</file>`;
      blocks.push(block);
      bytes += block.length;
    }

    if (blocks.length === 0) return null;

    return {
      role: 'user',
      content: `<context_files>\n${blocks.join('\n\n')}\n</context_files>`,
      _relevantFiles: true,
    };
  }

  /**
   * Record a file touch on the session's fileCache. Tool handlers and
   * IDE integrations call this so the relevant-files injector has data
   * to rank against.
   */
  recordFileTouch(filePath, { source = 'agent', content = null } = {}) {
    if (!filePath || !this.session) return;
    if (this.session.fileCache instanceof Map) {
      this.session.fileCache.set(filePath, { content, mtime: Date.now() });
    }
    if (source === 'user' && this.session.userWrites instanceof Map) {
      this.session.userWrites.set(filePath, Date.now());
    }
  }

  _estimateTotalChars(messages) {
    return messages.reduce((sum, m) => {
      if (typeof m?.content === 'string') return sum + m.content.length;
      if (Array.isArray(m?.content)) {
        return sum + m.content.reduce((s, p) => s + (typeof p?.text === 'string' ? p.text.length : 0), 0);
      }
      return sum;
    }, 0);
  }

  _messageCutoff(messages, budget) {
    let remaining = budget;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'system') continue;
      const size = typeof m?.content === 'string' ? m.content.length : 0;
      // Always keep the latest non-system message even if it alone
      // exceeds budget — overBudgetAfterTier1 signals the caller to
      // escalate to Tier 2 (LLM summarization) instead of dropping
      // the user's actual request.
      if (size > remaining) return i === messages.length - 1 ? i : i + 1;
      remaining -= size;
    }
    return 0;
  }

  _collapseMessages(messages) {
    if (this.messageIndex <= 0) return messages;
    const kept = [];
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role === 'system' || i >= this.messageIndex) {
        kept.push(messages[i]);
      }
    }
    return kept;
  }

  _parsedAssistantMessage(msg) {
    if (msg?.role !== 'assistant') return null;
    const cached = this.assistantMessageCache.get(msg);
    if (cached) return cached;

    const filesTouched = new Map();
    const tcs = msg.tool_calls || msg.toolCalls || [];
    for (const tc of tcs) {
      const fn = tc?.function?.name ?? tc?.name;
      let args = tc?.function?.arguments ?? tc?.arguments;
      if (typeof args === 'string') {
        try { args = JSON.parse(args); } catch { args = null; }
      }
      if (!fn || !args) continue;

      switch (fn) {
        case 'read_file':
        case 'write_file':
        case 'edit_file':
          if (args.path) filesTouched.set(args.path, Date.now());
          break;
        case 'multi_edit':
          for (const e of args.edits ?? []) {
            if (e?.path) filesTouched.set(e.path, Date.now());
          }
          break;
        default:
          break;
      }
    }
    const result = { filesTouched };
    this.assistantMessageCache.set(msg, result);
    return result;
  }

  _shouldSendRelevantFiles(messages) {
    if (!Array.isArray(messages)) return false;
    for (const m of messages) {
      if (m?.role !== 'user') continue;
      const body = typeof m.content === 'string' ? m.content : '';
      if (body.includes('<context_files>')) return false;
    }
    return true;
  }

  async _readFile(relPath) {
    try {
      const abs = path.isAbsolute(relPath)
        ? relPath
        : path.join(this.session?.projectDir || '.', relPath);
      const body = await fs.readFile(abs, 'utf-8');
      return body.length > 8000 ? body.slice(0, 8000) + '\n…[truncated]' : body;
    } catch {
      return null;
    }
  }
}

/**
 * Lazy accessor — session.ctxManager is created on first use so sessions
 * without a ChatContextManager footprint pay nothing.
 */
export function getOrCreateCtxManager(session) {
  if (!session) return null;
  if (!session.ctxManager) session.ctxManager = new ChatContextManager(session);
  return session.ctxManager;
}
