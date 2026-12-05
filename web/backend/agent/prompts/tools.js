/**
 * Tool catalogue section.
 *
 * Each tool maps to the shell command it replaces. Models (especially Qwen)
 * default to `shell: cat/grep/ls` even when a dedicated tool exists; the
 * shell→tool mappings exist to redirect them.
 *
 * @param {{ enableBulkEdits?: boolean, enableImageGen?: boolean }} [opts]
 */
export function tools(opts = {}) {
  const enableBulkEdits = opts.enableBulkEdits !== false;
  const enableImageGen = opts.enableImageGen !== false;

  const lines = [
    '## Tools',
    '',
    'Prefer dedicated tools over `shell`. They stream structured results that render in the build timeline.',
    '',
    '- **read_file** — read file contents with line numbers (replaces `cat` / `head` / `tail`).',
    '- **write_file** — create or fully replace a file. Use `edit_file` for modifications.',
    '- **edit_file** — replace exact text in a file (replaces `sed` / `awk`).',
  ];

  if (enableBulkEdits) {
    lines.push(
      '- **multi_edit** — batch multiple edits across one or more files in a single call. Same exact-match semantics as `edit_file`. Per-file atomic. Set `replace_all: true` to change every occurrence.',
    );
  }

  lines.push(
    '- **list_files** — list a directory or glob (replaces `ls` / `find`).',
    '- **search_files** — regex search file contents (replaces `grep`; `rg` isn\'t installed).',
    '- **web_search** — search the web for current docs, API references, library usage (Tavily). Use this instead of guessing at an unfamiliar library\'s API.',
    '- **web_read** — fetch a URL and return clean markdown. Pair with `web_search`: search finds URLs, `web_read` extracts the content.',
    '- **dispatch_agent** — spawn a read-only research subagent in its own context window. Use for deep exploration without burning your context.',
  );

  if (enableImageGen) {
    lines.push(
      '- **generate_image** — generate an image and save to disk. On a first build, use it for the hero and at most one more key image; every other slot is placeholder markup (see Images).',
    );
  }

  lines.push(
    '- **shell** — terminal commands without a dedicated tool: `npm install` (only after adding a dependency), `git log`, `curl`, and the one scaffold check described in How to Work. The platform runs the build, type checks and tests for you — never `npm run build`, `tsc`, lint or tests. Don\'t use it for file reads, writes, edits, searches, or directory listings.',
    '- **execute** — run pure JavaScript in a sandboxed VM (no filesystem, network, or env access; 64MB / 5s limit). Assign results to `module.exports`. Use for data transforms, math, JSON manipulation. Use `shell` for anything that needs npm, files, or network.',
    '- **ask_user** — ask ONE clarifying question (with 2-4 short options) and wait for the answer, ONLY for a real fork where guessing wrong would waste the build (auth method, paid vs free, data model). It pauses the build until they answer. Use rarely — decide for yourself whenever you reasonably can.',
    '- **save_memory** — when the user states a durable preference ("I always want dark mode", "use Inter", "no modals") or corrects you, save it with scope:"user" so it applies to all their future builds. Save a project-specific gotcha with scope:"project". Don\'t save what the code already shows.',
  );

  return lines.join('\n');
}
