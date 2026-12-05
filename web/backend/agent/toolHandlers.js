/**
 * Tool Handlers — Robust implementations of each agent tool
 *
 * Every handler:
 *   1. Validates inputs (path traversal, argument types)
 *   2. Executes the operation
 *   3. Returns a string result (success or error — model sees both)
 *   4. Truncates output to prevent context blow-up
 *
 * IMPROVEMENT over Codex: Codex's tool output goes directly into context
 * with no size limit. A single `cat` of a large file can consume the entire
 * context window. We truncate all tool outputs with a configurable limit
 * and tell the model how much was cut.
 *
 * IMPROVEMENT: Path traversal protection. Codex relies on sandbox enforcement
 * (OS-level). We validate paths in-process before touching the filesystem,
 * preventing any access outside the project root even without a sandbox.
 *
 * The handlers live in ./tools/, one module per tool family; this file only
 * builds the shared ctx and merges the families.
 */

import path from 'path';
import { getSessionFileCache } from './fileCache.js';
import { log, safePath } from './tools/shared.js';
import { createShellTools } from './tools/shell.js';
import { createFileTools } from './tools/files.js';
import { createSearchTools } from './tools/search.js';
import { createSessionTools } from './tools/session.js';
import { createBackendTools } from './tools/backend.js';
import { createImageTools } from './tools/image.js';

export { backendUnavailableDirective } from './tools/backend.js';

/**
 * Create a set of tool handler functions bound to a specific project root.
 *
 * @param {string} projectRoot - Absolute path to the project directory
 * @returns {object} Map of tool name → async handler function
 */
export function createToolHandlers(projectRoot, context = {}) {
  // Normalize once
  const root = path.resolve(projectRoot);
  const { sessionId, projectId, scaffoldId, session, sendAll } = context;

  // Session-scoped file-content cache. Keyed by (absPath, mtimeMs).
  // Invalidated by write_file / edit_file below.
  // See feature-workspace-optimization.md §5.
  const fileCache = getSessionFileCache(sessionId);

  // Everything the tool-family factories share, passed explicitly. Per-family
  // state (the read-before-edit cache, the backend latch) lives in its factory.
  const ctx = { root, context, sessionId, projectId, scaffoldId, session, sendAll, log, fileCache, safePath };

  const { shell, execute } = createShellTools(ctx);
  const { read_file, write_file, edit_file, multi_edit } = createFileTools(ctx);
  const { list_files, search_files, web_search, web_read } = createSearchTools(ctx);
  const { task_create, task_update, task_list, propose_plan, ask_user, save_memory } = createSessionTools(ctx);
  const { backend_provision, backend_create_table, backend_seed, backend_query } = createBackendTools(ctx);
  const { generate_image } = createImageTools(ctx);

  // Key order is model-visible (agentLoop lists Object.keys in its unknown-tool
  // error), so it stays the historical order rather than grouping by module.
  return {
    shell,
    read_file,
    write_file,
    edit_file,
    multi_edit,
    list_files,
    task_create,
    task_update,
    task_list,
    propose_plan,
    ask_user,
    save_memory,
    backend_provision,
    backend_create_table,
    backend_seed,
    backend_query,
    web_search,
    web_read,
    search_files,
    generate_image,
    execute,
  };
}
