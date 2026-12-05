/**
 * Shared helpers for the agent tool handlers: the ToolHandlers logger,
 * output budgeting, and the project-root path guard every file-touching
 * tool goes through. Pure functions and constants only — per-handler-set
 * state lives on the ctx object built in createToolHandlers.
 */

import fs from 'fs/promises';
import path from 'path';
import { createLogger } from '../../lib/logger.js';

export const log = createLogger('ToolHandlers');

/**
 * Maximum characters in a single tool output before budgeting kicks in.
 * 30K chars ~ 7500 tokens. Generous for most commands, small enough
 * to not blow the context window on a single tool call.
 */
export const MAX_OUTPUT_CHARS = 30_000;

/**
 * Preview size when full output is persisted to disk.
 * The LLM sees this much + a path to the full file.
 */
const BUDGET_PREVIEW_CHARS = 2_000;

/**
 * Directory for persisted tool results (relative to project root).
 */
const TOOL_RESULTS_DIR = '.tool-results';

export function isAgentTranscriptPath(projectRoot, requestedPath) {
  const relative = path.relative(
    path.resolve(projectRoot),
    path.resolve(projectRoot, requestedPath),
  ).split(path.sep).join('/');
  return relative === 'CONVERSATION.md'
    || relative === 'CONVERSATION.archive.lz4'
    || relative === '.conversation-history'
    || relative.startsWith('.conversation-history/');
}

export function isAgentToolResultPath(projectRoot, requestedPath) {
  const relative = path.relative(
    path.resolve(projectRoot),
    path.resolve(projectRoot, requestedPath),
  ).split(path.sep).join('/');
  return relative === '.tool-results' || relative.startsWith('.tool-results/');
}

/**
 * Atomic write (audit C3): write to a sibling temp file and rename. A crash,
 * abort, or ENOSPC mid-write must never leave a user file truncated. Strings
 * are written as UTF-8; Buffers are written byte-for-byte.
 */
export async function writeFileAtomic(fullPath, content) {
  const tmpPath = `${fullPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await fs.writeFile(tmpPath, content, typeof content === 'string' ? 'utf-8' : undefined);
  try {
    await fs.rename(tmpPath, fullPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

/**
 * Resolve `relPath` under `root` for a HOST-side read or write without
 * following any symlink below the root. The agent's shell can plant links in
 * the project (plan.md -> ~/.ssh/..., .codebase -> /etc), and host writers run
 * with the backend's privileges, so every existing component is lstat'ed.
 * Returns the absolute path under the realpath'd root.
 */
export async function resolveNoFollow(root, relPath) {
  const realRoot = await fs.realpath(path.resolve(root));
  if (typeof relPath !== 'string' || !relPath || path.isAbsolute(relPath)) {
    throw new Error(`Path "${relPath}" must be relative to the project root.`);
  }
  const parts = path.normalize(relPath).split(path.sep).filter((p) => p && p !== '.');
  if (parts.length === 0 || parts.includes('..')) {
    throw new Error(`Path "${relPath}" resolves outside the project root.`);
  }
  let current = realRoot;
  for (const part of parts) {
    current = path.join(current, part);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (err) {
      if (err.code === 'ENOENT') break;
      throw err;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to follow symlink at "${path.relative(realRoot, current)}".`);
    }
  }
  return path.join(realRoot, ...parts);
}

/**
 * Host-side write that never follows a symlink under `root`: parents are
 * created one level at a time and re-checked, then the file lands via an
 * atomic rename (which replaces, never follows, the destination entry).
 */
export async function writeFileNoFollow(root, relPath, content) {
  const fullPath = await resolveNoFollow(root, relPath);
  const realRoot = await fs.realpath(path.resolve(root));
  let dir = realRoot;
  for (const part of path.relative(realRoot, path.dirname(fullPath)).split(path.sep).filter(Boolean)) {
    dir = path.join(dir, part);
    await fs.mkdir(dir).catch((err) => { if (err.code !== 'EEXIST') throw err; });
    const stat = await fs.lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`Refusing to write through non-directory or symlink "${path.relative(realRoot, dir)}".`);
    }
  }
  const existing = await fs.lstat(fullPath).catch(() => null);
  if (existing?.isSymbolicLink()) {
    throw new Error(`Refusing to follow symlink at "${path.relative(realRoot, fullPath)}".`);
  }
  await writeFileAtomic(fullPath, content);
  return fullPath;
}

/**
 * Maximum lines in file listings and search results.
 */
export const MAX_RESULT_LINES = 500;

/**
 * Truncate output string with a notice if it exceeds the limit.
 * @param {string} output
 * @param {number} [limit=MAX_OUTPUT_CHARS]
 * @returns {string}
 */

/**
 * Budget tool output: if within limit, return as-is. If over limit,
 * persist full output to disk and return a preview + file path.
 * The LLM can then read_file the persisted output for specific sections.
 */
export async function truncateOutput(output, limit = MAX_OUTPUT_CHARS, projectRoot = null) {
  if (output.length <= limit) return output;

  // If we have a project root, persist to disk instead of just truncating
  if (projectRoot) {
    try {
      // Self-ignoring directory (audit B5): persisted outputs can carry env
      // dumps and command output verbatim; nothing else gitignored this dir,
      // so it sat in the deployable project tree. Both writes refuse planted
      // symlinks — this runs on the host with backend privileges.
      await writeFileNoFollow(projectRoot, path.join(TOOL_RESULTS_DIR, '.gitignore'), '*\n');
      const filename = `result-${Date.now()}.txt`;
      const relativePath = path.join(TOOL_RESULTS_DIR, filename);
      await writeFileNoFollow(projectRoot, relativePath, output);

      const preview = output.slice(0, BUDGET_PREVIEW_CHARS);
      return `${preview}\n\n--- OUTPUT PERSISTED (${output.length.toLocaleString()} chars total) ---\nFull output saved to: ${relativePath}\nExplore with: read_file ${relativePath} (use offset/limit to navigate)`;
    } catch (err) {
      log.warn('Failed to persist tool result, falling back to truncation', { error: err.message });
    }
  }

  // Fallback: simple truncation (no project root or disk write failed)
  const kept = output.slice(0, limit);
  const cutChars = output.length - limit;
  return `${kept}\n\n--- OUTPUT TRUNCATED (${cutChars.toLocaleString()} chars cut, ${output.length.toLocaleString()} total) ---\nUse read_file with offset/limit or refine your command to see specific sections.`;
}


/**
 * Validate that a resolved path stays within the project root.
 * Prevents directory traversal attacks (../../etc/passwd).
 *
 * @param {string} projectRoot - Absolute path to project root
 * @param {string} filePath - User-provided relative path
 * @returns {string} Resolved absolute path (safe)
 * @throws {Error} If path escapes project root
 */
// Files and directories the agent must never write to (write_file/edit_file).
// Two reasons live here:
//   - Instruction sources (AGENTS.md, CONTEXT.md, RULES.md, .codex, .claude,
//     .codebase) are loaded back into the system prompt on the next turn, so a
//     write is a persistent prompt-injection vector. Only the ROOT instruction
//     files matter for injection; per-folder AGENTS.md are NOT listed here and
//     stay agent-maintainable (DOX living docs). The init-time path
//     (writeAgentsMd in agentsmd.js) writes AGENTS.md directly via fs and
//     bypasses these handlers — the intended escape hatch.
//   - lib/contract/ holds a compiled, audited contract artifact (bytecode+ABI)
//     that the scaffold deploys from the user's wallet. The shell guard already
//     refuses deleting it, but write_file/edit_file bypass that guard, so it is
//     listed here too: the agent must never rewrite or swap the contract.
export const RESERVED_INSTRUCTION_PATHS = [
  'AGENTS.md',
  'AGENTS.override.md',
  'CONTEXT.md',
  'DESIGN.md',
  'RULES.md',
  '.codex',
  '.claude',
  '.codebase',
  'lib/contract',
];

const RESERVED_LOWER = RESERVED_INSTRUCTION_PATHS.map((p) => p.toLowerCase());

/**
 * Is a root-relative path a reserved instruction path (or under one)?
 * Case-insensitive: macOS/Windows volumes resolve `agents.md` to AGENTS.md.
 * Returns the matched reserved entry, or null.
 */
export function isReservedInstructionPath(relPath) {
  if (typeof relPath !== 'string' || !relPath) return null;
  const rel = path.posix.normalize(relPath.split(path.sep).join('/'))
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (!rel || rel === '.' || rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel)) return null;
  const idx = RESERVED_LOWER.findIndex((r) => rel === r || rel.startsWith(`${r}/`));
  return idx >= 0 ? RESERVED_INSTRUCTION_PATHS[idx] : null;
}

function assertNotReserved(relPath, filePath) {
  if (isReservedInstructionPath(relPath)) {
    throw new Error(`Path "${filePath}" is reserved for system instructions and cannot be modified by the agent.`);
  }
}

export async function safePath(projectRoot, filePath, { write = false } = {}) {
  // Normalize and resolve to absolute
  const resolved = path.resolve(projectRoot, filePath);
  const normalizedRoot = path.resolve(projectRoot);

  // Lexical check first — catches the classical `../../etc/passwd`
  // traversal without touching the filesystem.
  if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
    throw new Error(`Path "${filePath}" resolves outside project root. Access denied.`);
  }

  // F14a: agent never WRITES to its own system-instruction sources. Reads are
  // allowed — the system prompt's own first-move instructions tell the model
  // to `read_file RULES.md` / the scaffold manifest, and refusing the read
  // with a "cannot be modified" error was an undiagnosable contradiction the
  // model rationally retried (audit A1: a turn-one loop generator). Checked
  // on the typed path here and again on the realpath below, so a symlinked
  // alias (`ln -s . a; write a/AGENTS.md`) cannot reach a reserved file.
  if (write) assertNotReserved(path.relative(normalizedRoot, resolved), filePath);

  // F15: realpath check. The lexical check above passes a path like
  // `<root>/escape` even if `escape` is a symlink to /etc/passwd; we
  // need to follow links and verify the target is still inside the
  // realpath-resolved project root. For non-existent paths (write_file
  // creating a new file) realpath ENOENTs — walk up until we find a real
  // ancestor and check that.
  const realRoot = await fs.realpath(normalizedRoot).catch(() => normalizedRoot);
  let real;
  try {
    real = await fs.realpath(resolved);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    let ancestor = path.dirname(resolved);
    while (ancestor !== path.dirname(ancestor)) {
      let realAncestor;
      try {
        realAncestor = await fs.realpath(ancestor);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        ancestor = path.dirname(ancestor);
        continue;
      }
      if (!realAncestor.startsWith(realRoot + path.sep) && realAncestor !== realRoot) {
        throw new Error(`Path "${filePath}" parent escapes project root via symlink. Access denied.`);
      }
      if (write) {
        const realTarget = path.join(realAncestor, path.relative(ancestor, resolved));
        assertNotReserved(path.relative(realRoot, realTarget), filePath);
      }
      return resolved;
    }
    return resolved;
  }
  if (!real.startsWith(realRoot + path.sep) && real !== realRoot) {
    throw new Error(`Path "${filePath}" escapes project root via symlink. Access denied.`);
  }
  if (write) assertNotReserved(path.relative(realRoot, real), filePath);
  return real;
}
