/**
 * CONVERSATION.md — Serialize/parse conversation history to a markdown file.
 * Dual-write: disk + Convex messages table.
 *
 * Format: YAML-style front matter per message, human-readable, git-diffable.
 * Split on `\n---\nrole:` to avoid false splits from `---` in content.
 * Tool results truncated to 2KB (model already processed the full result).
 *
 * Q-36 Phase 4: When the live markdown file exceeds COMPACT_DISK_THRESHOLD,
 * oldest messages are compressed into a CONVERSATION.archive.lz4 sidecar as
 * JSON (bypassing the markdown parser roundtrip concern). On read, the archive
 * is transparently merged with the live tail. Gated on MESSAGE_COMPRESSION_ENABLED.
 */

import fs from 'fs/promises';
import path from 'path';
import { createLogger } from '../lib/logger.js';
import { convexMutation } from '../lib/convexClient.js';
import { flag } from '../lib/env.js';
import { StreamingMessageParser } from './structuredParser.js';

const log = createLogger('ConversationFile');

/** Q-36: Disk-side compression threshold (100KB). */
const COMPACT_DISK_THRESHOLD = 100 * 1024;
/** Q-36: Fraction of messages to archive when threshold is crossed. */
const ARCHIVE_FRACTION = 0.8;
const ARCHIVE_FILENAME = 'CONVERSATION.archive.lz4';

// Lazy-load Convex API
let _api = null;
async function getApi() {
  if (!_api) {
    try { _api = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')); } catch { /* not generated yet */ }
  }
  return _api;
}

const FILENAME = 'CONVERSATION.md';
const MAX_TOOL_RESULT_LENGTH = 2048;
const MAX_MESSAGES = 200;
const FILE_HEADER = '<!-- version: 1 -->\n<!-- Auto-generated conversation log — do not edit manually -->\n\n';

/**
 * Serialize a single message to a markdown block string.
 * @param {object} msg - Chat Completions message
 * @returns {string}
 */
export function serializeMessage(msg) {
  const lines = ['---'];
  lines.push(`role: ${msg.role}`);
  lines.push(`timestamp: ${new Date().toISOString()}`);

  if (msg.tool_calls) {
    lines.push(`tool_calls: ${JSON.stringify(msg.tool_calls)}`);
  }
  if (msg.tool_call_id) {
    lines.push(`tool_call_id: ${msg.tool_call_id}`);
  }
  if (msg.name) {
    lines.push(`name: ${msg.name}`);
  }

  lines.push('---');
  lines.push('');

  // Content — truncate tool results, strip Q-18 advisory markup from assistant text
  let content = msg.content || '';
  if (typeof content !== 'string') {
    content = JSON.stringify(content);
  }
  if (msg.role === 'assistant' && content) {
    // Drop any <cbArtifact>/<cbAction> markup before it hits disk. The markup
    // is a live-stream UI signal; resumed sessions should not replay it.
    content = StreamingMessageParser.stripArtifacts(content);
  }
  if (msg.role === 'tool' && content.length > MAX_TOOL_RESULT_LENGTH) {
    content = content.slice(0, MAX_TOOL_RESULT_LENGTH) + '\n\n[... truncated]';
  }
  lines.push(content);
  lines.push('');

  return lines.join('\n');
}

/**
 * Serialize a full conversation to file content.
 * @param {Array} messages - Array of Chat Completions messages
 * @returns {string}
 */
export function serializeConversation(messages) {
  // Cap at MAX_MESSAGES (keep most recent)
  const capped = messages.length > MAX_MESSAGES
    ? messages.slice(-MAX_MESSAGES)
    : messages;

  return FILE_HEADER + capped.map(serializeMessage).join('\n');
}

/**
 * Parse CONVERSATION.md content back into messages array.
 * Lenient — skips unparseable blocks, recovers what it can.
 * @param {string} mdContent - File content
 * @returns {Array} Parsed messages
 */
export function parseConversation(mdContent) {
  if (!mdContent || !mdContent.trim()) return [];

  // Strip header comment lines
  const content = mdContent.replace(/^<!--[^>]*-->\n*/gm, '').trim();
  if (!content) return [];

  // Split on block boundaries: \n---\nrole:
  // First block may start with ---\nrole: at the very beginning
  const blocks = [];
  const splitPattern = /\n---\nrole:/g;

  // Normalize: ensure content starts cleanly
  let normalized = content;
  if (normalized.startsWith('---\nrole:')) {
    normalized = '\n' + normalized; // prepend newline so first block also matches
  }

  let match;
  const indices = [];

  while ((match = splitPattern.exec(normalized)) !== null) {
    indices.push(match.index);
  }

  if (indices.length === 0) return [];

  for (let i = 0; i < indices.length; i++) {
    const start = indices[i];
    const end = i + 1 < indices.length ? indices[i + 1] : normalized.length;
    // Each block starts with \n---\nrole: — strip the leading \n---\n
    let block = normalized.slice(start, end).replace(/^\n---\n/, '');
    blocks.push(block);
  }

  const messages = [];
  let dropped = 0;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    try {
      const msg = parseBlock(block);
      if (msg && msg.role) {
        messages.push(msg);
      } else {
        dropped++;
        log.warn('parseConversation dropped block', {
          blockIndex: i,
          reason: 'no role',
          preview: block.slice(0, 120),
        });
      }
    } catch (err) {
      dropped++;
      log.warn('parseConversation dropped block', {
        blockIndex: i,
        reason: 'parse error',
        error: err.message,
        preview: block.slice(0, 120),
      });
    }
  }

  if (dropped > 0) {
    log.warn('parseConversation completed with drops', {
      totalBlocks: blocks.length,
      parsed: messages.length,
      dropped,
    });
  }

  return messages;
}

/**
 * Parse a single block (after split) into a message object.
 * Block format: "role: ...\ntimestamp: ...\n...\n---\n\ncontent..."
 * @param {string} block
 * @returns {object|null}
 */
function parseBlock(block) {
  // Find the closing --- that ends the front matter
  const closingIdx = block.indexOf('\n---\n');
  if (closingIdx === -1) {
    // Try block ending with --- at the very end or just front matter
    const altIdx = block.indexOf('\n---');
    if (altIdx === -1) return null;
    // Front matter only, no content
    const frontMatter = block.slice(0, altIdx);
    return parseFrontMatter(frontMatter, '');
  }

  const frontMatter = block.slice(0, closingIdx);
  const content = block.slice(closingIdx + 5).trim(); // skip \n---\n

  return parseFrontMatter(frontMatter, content);
}

/**
 * Parse front matter key-value lines into a message object.
 * @param {string} fm - Front matter text
 * @param {string} content - Message content
 * @returns {object|null}
 */
function parseFrontMatter(fm, content) {
  const msg = {};
  const lines = fm.split('\n');

  for (const line of lines) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;

    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 1).trim();

    switch (key) {
      case 'role':
        msg.role = value;
        break;
      case 'tool_call_id':
        msg.tool_call_id = value;
        break;
      case 'name':
        msg.name = value;
        break;
      case 'tool_calls':
        try {
          msg.tool_calls = JSON.parse(value);
        } catch {
          // Skip malformed tool_calls
        }
        break;
      // timestamp is informational, not needed for rehydration
    }
  }

  if (!msg.role) return null;

  // For assistant messages with tool_calls and no content, content can be null
  if (content) {
    msg.content = content;
  } else if (msg.role !== 'assistant' || !msg.tool_calls) {
    msg.content = content || '';
  }

  return msg;
}

/**
 * Atomic full rewrite of CONVERSATION.md (tmp file + rename).
 *
 * Q-36 Phase 4: when MESSAGE_COMPRESSION_ENABLED=1 and the serialized
 * content exceeds COMPACT_DISK_THRESHOLD, the oldest ARCHIVE_FRACTION of
 * messages are compressed into CONVERSATION.archive.lz4 as JSON. Only the
 * newest tail stays as live markdown for human readability and cheap
 * tail-reading.
 *
 * @param {string} projectDir
 * @param {Array} messages
 */
export async function writeConversationFile(projectDir, messages, sessionId) {
  const filePath = path.join(projectDir, FILENAME);
  const tmpPath = filePath + '.tmp.' + process.pid;

  try {
    const content = serializeConversation(messages);

    // Q-36: disk-side compression when the file is large enough to matter
    if (flag('MESSAGE_COMPRESSION_ENABLED', false)
        && Buffer.byteLength(content, 'utf-8') >= COMPACT_DISK_THRESHOLD
        && messages.length > 10) {
      await _compactToDisk(projectDir, messages, content, sessionId);
      return;
    }

    await fs.writeFile(tmpPath, content, 'utf-8');
    await fs.rename(tmpPath, filePath);
    log.debug('Wrote CONVERSATION.md', { messages: messages.length, path: filePath });

    // Dual-write to Convex messages table (fire-and-forget)
    _dualWriteConvex(messages, sessionId);
  } catch (err) {
    // Clean up tmp file on failure
    try { await fs.unlink(tmpPath); } catch {}
    log.error('Failed to write CONVERSATION.md', { error: err.message });
    throw err;
  }
}

/**
 * Q-36: Split messages into archive (LZ4-compressed JSON) + live markdown
 * tail. Merges with any existing archive so history accumulates.
 * @param {string} projectDir
 * @param {Array} messages - Full message array
 * @param {string} content - Already-serialized markdown (for live tail sizing)
 * @param {string} [sessionId]
 */
async function _compactToDisk(projectDir, messages, content, sessionId) {
  const { compressHistoryBlob, decompressHistoryBlob } = await import('../lib/lz4Node.js');
  const livePath = path.join(projectDir, FILENAME);
  const archivePath = path.join(projectDir, ARCHIVE_FILENAME);
  const tmpArchive = archivePath + '.tmp.' + process.pid;
  const tmpLive = livePath + '.tmp.' + process.pid;

  const splitIdx = Math.floor(messages.length * ARCHIVE_FRACTION);
  const toArchive = messages.slice(0, splitIdx);
  const liveTail = messages.slice(splitIdx);

  // Merge with existing archive if present
  let merged = toArchive;
  try {
    const existing = await fs.readFile(archivePath);
    const decoded = await decompressHistoryBlob(existing);
    merged = [...decoded, ...toArchive];
  } catch (e) {
    if (e.code !== 'ENOENT') {
      log.warn('Failed to read existing archive, starting fresh', { error: e.message });
    }
  }

  // Hard cap: if merged exceeds 5MB raw, drop the oldest 25%
  const mergedJson = JSON.stringify(merged);
  if (Buffer.byteLength(mergedJson, 'utf-8') > 5 * 1024 * 1024) {
    const dropCount = Math.floor(merged.length * 0.25);
    merged = merged.slice(dropCount);
    log.warn('history.compact.truncate', { dropped: dropCount, remaining: merged.length });
  }

  const compressed = await compressHistoryBlob(merged);
  const liveContent = serializeConversation(liveTail);

  // Atomic writes: tmp → rename for both files
  await fs.writeFile(tmpArchive, compressed);
  await fs.writeFile(tmpLive, liveContent, 'utf-8');
  await fs.rename(tmpArchive, archivePath);
  await fs.rename(tmpLive, livePath);

  log.info('history.compact.done', {
    sessionId,
    archived: merged.length,
    live: liveTail.length,
    archiveBytes: compressed.length,
    ratio: ((1 - compressed.length / Buffer.byteLength(content, 'utf-8')) * 100).toFixed(1) + '%',
  });

  _dualWriteConvex(messages, sessionId);
}

/**
 * Fire-and-forget dual-write to Convex messages table.
 * @param {Array} messages
 * @param {string} [sessionId]
 */
async function _dualWriteConvex(messages, sessionId) {
  if (!sessionId) return;
  try {
    const convexApi = await getApi();
    if (!convexApi) return;
    for (const msg of messages) {
      convexMutation(convexApi.internal.messages.append, {
        sessionId,
        role: msg.role,
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content || ''),
        toolCalls: msg.tool_calls || undefined,
        toolCallId: msg.tool_call_id || undefined,
        name: msg.name || undefined,
      }).catch(() => {});
    }
  } catch { /* best-effort */ }
}

/**
 * Append new messages to CONVERSATION.md (creates file if missing).
 * @param {string} projectDir
 * @param {Array} newMessages
 */
export async function appendToConversationFile(projectDir, newMessages, sessionId) {
  if (!newMessages || newMessages.length === 0) return;

  const filePath = path.join(projectDir, FILENAME);

  try {
    // Check if file exists
    let exists = true;
    try {
      await fs.access(filePath);
    } catch {
      exists = false;
    }

    if (!exists) {
      // Create with header + messages
      const content = FILE_HEADER + newMessages.map(serializeMessage).join('\n');
      await fs.writeFile(filePath, content, 'utf-8');
    } else {
      // Append only new messages
      const content = '\n' + newMessages.map(serializeMessage).join('\n');
      await fs.appendFile(filePath, content, 'utf-8');
    }

    log.debug('Appended to CONVERSATION.md', { count: newMessages.length });

    // Dual-write to Convex messages table (fire-and-forget)
    if (sessionId) {
      const convexApi = await getApi();
      if (convexApi) {
        for (const msg of newMessages) {
          convexMutation(convexApi.internal.messages.append, {
            sessionId,
            role: msg.role,
            content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content || ''),
            toolCalls: msg.tool_calls || undefined,
            toolCallId: msg.tool_call_id || undefined,
            name: msg.name || undefined,
          }).catch(() => {});
        }
      }
    }
  } catch (err) {
    log.error('Failed to append to CONVERSATION.md', { error: err.message });
    throw err;
  }
}

/**
 * Read and parse CONVERSATION.md, merging with any LZ4 archive on disk.
 *
 * Q-36 Phase 4: If CONVERSATION.archive.lz4 exists, decompress it and
 * prepend those messages before the live markdown tail. This is transparent
 * to callers — the returned array is the full history regardless of whether
 * compression has been applied.
 *
 * @param {string} projectDir
 * @returns {Promise<Array|null>}
 */
export async function readConversationFile(projectDir) {
  const filePath = path.join(projectDir, FILENAME);

  try {
    const content = await fs.readFile(filePath, 'utf-8');
    const parsed = parseConversation(content);

    // Defensive sanitize pass — catches content written before the sanitizer
    // wiring landed or before a new pattern was added. Rewrites the file in
    // place when it fires so the secret does not linger on disk.
    const { sanitizeMessages } = await import('./promptSanitizer.js');
    const { messages, redacted, count, types } = sanitizeMessages(parsed);
    if (redacted) {
      log.error('Pre-sanitizer secrets found in CONVERSATION.md — redacting on load', {
        projectDir, count, types,
      });
      try {
        await writeConversationFile(projectDir, messages);
      } catch (rewriteErr) {
        log.warn('Failed to rewrite sanitized CONVERSATION.md', { error: rewriteErr.message });
      }
    }

    // Q-36: merge archived history if an LZ4 sidecar exists
    const archived = await _readArchive(projectDir);
    const merged = archived.length > 0 ? [...archived, ...messages] : messages;

    log.debug('Read CONVERSATION.md', {
      messages: merged.length,
      live: messages.length,
      archived: archived.length,
    });
    return merged;
  } catch (err) {
    if (err.code === 'ENOENT') {
      // No live file — still check for an archive-only situation
      const archived = await _readArchive(projectDir);
      if (archived.length > 0) {
        log.debug('Read CONVERSATION.md (archive only)', { archived: archived.length });
        return archived;
      }
      return null;
    }
    log.error('Failed to read CONVERSATION.md', { error: err.message });
    return null; // Graceful fallback — treat as missing
  }
}

/**
 * Q-36: Read and decompress the LZ4 archive sidecar. Returns [] on
 * missing/corrupt archive — never blocks session restore.
 * @param {string} projectDir
 * @returns {Promise<Array>}
 */
async function _readArchive(projectDir) {
  const archivePath = path.join(projectDir, ARCHIVE_FILENAME);
  try {
    const buf = await fs.readFile(archivePath);
    const { decompressHistoryBlob } = await import('../lib/lz4Node.js');
    const messages = await decompressHistoryBlob(buf);
    log.debug('Decompressed archive', { archivePath, messages: messages.length });
    return messages;
  } catch (e) {
    if (e.code !== 'ENOENT') {
      log.warn('Failed to decompress archive, ignoring', { error: e.message, archivePath });
    }
    return [];
  }
}

/**
 * Archive the current CONVERSATION.md to .conversation-history/ before compaction.
 * Creates a timestamped read-only snapshot. Non-blocking — failures are logged but ignored.
 * @param {string} projectDir
 */
export async function archiveConversation(projectDir) {
  const srcPath = path.join(projectDir, FILENAME);

  try {
    await fs.access(srcPath);
  } catch {
    return; // Nothing to archive
  }

  const archiveDir = path.join(projectDir, '.conversation-history');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const archivePath = path.join(archiveDir, `conversation-${stamp}.md`);

  try {
    await fs.mkdir(archiveDir, { recursive: true });
    await fs.copyFile(srcPath, archivePath);
    log.info('Archived conversation before compaction', { archivePath });
  } catch (err) {
    log.warn('Failed to archive conversation', { error: err.message });
  }
}
