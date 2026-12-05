/**
 * Lookup tools: list_files and search_files over the project tree, plus
 * web_search and web_read for pages outside it.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import { glob } from 'glob';
import { env } from '../../lib/env.js';
import { guardedFetch } from '../urlGuard.js';
import { fetch } from '../../lib/fetchWithRetry.js';
import {
  MAX_OUTPUT_CHARS,
  MAX_RESULT_LINES,
  truncateOutput,
  isAgentTranscriptPath,
  isAgentToolResultPath,
} from './shared.js';

// No-shell exec: the file and each arg are passed directly to the OS, so
// model-/attacker-controlled values (search patterns, globs) can never be
// interpreted by a shell. Use this for anything that takes untrusted args.
const execFileAsync = promisify(execFile);

/**
 * web_read cache — 15-minute TTL, max 50 entries, least-recently-used
 * eviction. Map order is recency order: a hit re-inserts its key, so the
 * first key is always the LRU entry. Exported for tests.
 */
export const webReadCache = new Map();
const WEB_READ_CACHE_TTL = 15 * 60 * 1000;
const WEB_READ_CACHE_MAX = 50;

function sweepExpiredWebReads(now) {
  for (const [key, entry] of webReadCache) {
    if (now - entry.time >= WEB_READ_CACHE_TTL) webReadCache.delete(key);
  }
}

function getCachedWebRead(key) {
  sweepExpiredWebReads(Date.now());
  const entry = webReadCache.get(key);
  if (!entry) return null;
  webReadCache.delete(key);
  webReadCache.set(key, entry);
  return entry.content;
}

function cacheWebRead(key, content) {
  const now = Date.now();
  sweepExpiredWebReads(now);
  webReadCache.delete(key);
  webReadCache.set(key, { content, time: now });
  while (webReadCache.size > WEB_READ_CACHE_MAX) {
    webReadCache.delete(webReadCache.keys().next().value);
  }
}

const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Make rg/grep hit paths relative to the project root. Strips both the
 * requested root and its realpath — on macOS the tmpdir root is a /var
 * symlink while the tools print /private/var paths — and escapes both,
 * since project paths may contain regex metacharacters.
 */
async function stripRootPrefixes(output, root) {
  let realRoot = root;
  try { realRoot = await fs.realpath(root); } catch { /* keep root */ }
  let stripped = output;
  for (const prefix of new Set([realRoot, root])) {
    stripped = stripped.replace(new RegExp(escapeRe(prefix) + '/?', 'g'), '');
  }
  return stripped;
}

export function createSearchTools(ctx) {
  const { root, sessionId, log, safePath } = ctx;

  return {
    /**
     * List files in a directory, optionally with glob matching.
     */
    async list_files({ path: dirPath, pattern }) {
      const targetDir = dirPath || '.';
      let fullPath;
      try {
        fullPath = await safePath(root, targetDir);
      } catch (err) {
        return `Error: ${err.message}`;
      }

      if (isAgentTranscriptPath(root, targetDir)) {
        return `Error: "${targetDir}" is an agent transcript, not app source. Search the actual app source instead.`;
      }

      try {
        if (pattern) {
          // The glob is model-controlled: absolute patterns and `..` segments
          // enumerate the host filesystem, so both are refused outright.
          const normalizedPattern = String(pattern).replace(/\\/g, '/');
          if (path.isAbsolute(normalizedPattern) || /^[a-zA-Z]:/.test(normalizedPattern) || normalizedPattern.startsWith('~')) {
            return `Error: pattern "${pattern}" must be relative to the project directory.`;
          }
          if (normalizedPattern.split('/').includes('..')) {
            return `Error: pattern "${pattern}" may not contain ".." segments.`;
          }
          // Glob search
          const rawMatches = await glob(normalizedPattern, {
            cwd: fullPath,
            root: fullPath,
            follow: false,
            dot: false,               // Skip hidden files by default
            nodir: false,
            ignore: [
              '**/node_modules/**',
              '**/.git/**',
              '**/dist/**',
              '**/.next/**',
              '**/build/**',
              '**/__pycache__/**',
              '**/.codebase/**',
            ],
          });
          // Belt and braces: every result must resolve (through symlinks)
          // inside the project root, or it is dropped.
          const realRoot = await fs.realpath(root).catch(() => path.resolve(root));
          const matches = [];
          for (const match of rawMatches) {
            const real = await fs.realpath(path.resolve(fullPath, match)).catch(() => null);
            if (real && (real === realRoot || real.startsWith(realRoot + path.sep))) matches.push(match);
          }

          if (matches.length === 0) return `No files matching "${pattern}" in ${targetDir}`;

          // Sort and truncate
          matches.sort();
          const shown = matches.slice(0, MAX_RESULT_LINES);
          const result = shown.join('\n');
          const extra = matches.length > MAX_RESULT_LINES
            ? `\n\n--- ${matches.length - MAX_RESULT_LINES} more files not shown ---`
            : '';

          return `${matches.length} files matching "${pattern}" in ${targetDir}:\n\n${result}${extra}`;

        } else {
          // Simple directory listing
          const entries = await fs.readdir(fullPath, { withFileTypes: true });
          const formatted = entries
            .sort((a, b) => {
              // Directories first, then files
              if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
              return a.name.localeCompare(b.name);
            })
            .map(e => `${e.isDirectory() ? '  [dir]  ' : '  [file] '}${e.name}`);

          return `Contents of ${targetDir} (${formatted.length} entries):\n\n${formatted.join('\n')}`;
        }

      } catch (err) {
        if (err.code === 'ENOENT') return `Error: Directory not found: ${targetDir}`;
        return `Error listing ${targetDir}: ${err.message}`;
      }
    },

    /**
     * Search file contents with regex.
     *
     * IMPROVEMENT: We use ripgrep (rg) for speed when available, with a
     * fallback to a simple recursive grep. Codex only has ripgrep.
     */
    async search_files({ pattern, path: dirPath, include }) {
      if (!pattern) return 'Error: "pattern" parameter is required.';

      const targetDir = dirPath || '.';
      let fullPath;
      try {
        fullPath = await safePath(root, targetDir);
      } catch (err) {
        return `Error: ${err.message}`;
      }

      if (isAgentTranscriptPath(root, targetDir)) {
        return `Error: "${targetDir}" is an agent transcript, not app source. Search the actual app source instead.`;
      }

      if (isAgentToolResultPath(root, targetDir)) {
        return 'Error: persisted tool output cannot be searched. Read one specific .tool-results/result-*.txt file with read_file and offset/limit instead.';
      }

      // Build ripgrep command
      const args = [
        'rg',
        '--line-number',
        '--no-heading',
        '--color=never',
        '--max-count=100',       // Max matches per file
        '--max-filesize=1M',     // Skip huge files
        // Default ignores
        '--glob=!node_modules',
        '--glob=!.git',
        '--glob=!dist',
        '--glob=!.next',
        '--glob=!build',
        '--glob=!*.min.js',
        '--glob=!*.min.css',
        '--glob=!package-lock.json',
        '--glob=!yarn.lock',
        '--glob=!CONVERSATION.md',
        '--glob=!CONVERSATION.archive.lz4',
        '--glob=!.conversation-history/**',
        '--glob=!.tool-results/**',
        '--glob=!.codebase/**',
      ];

      if (include) {
        args.push('--glob', include);
      }

      // The pattern itself (use -- to prevent pattern from being treated as flag)
      args.push('--', pattern, fullPath);

      try {
        // execFile (no shell): pattern/include reach rg as literal argv entries,
        // so `$(...)`, backticks, `;` etc. cannot execute on the host (B9 RCE).
        const { stdout } = await execFileAsync('rg', args.slice(1), {
          cwd: root,
          maxBuffer: 2 * 1024 * 1024,
          timeout: 30_000,
        });

        if (!stdout.trim()) return `No matches for "${pattern}" in ${targetDir}`;

        // Make paths relative to project root
        const output = await stripRootPrefixes(stdout, root);

        // Count and truncate
        const lines = output.trim().split('\n');
        if (lines.length > MAX_RESULT_LINES) {
          const shown = lines.slice(0, MAX_RESULT_LINES).join('\n');
          return await truncateOutput(
            `${lines.length} matches for "${pattern}" in ${targetDir} (showing first ${MAX_RESULT_LINES}):\n\n${shown}`,
            MAX_OUTPUT_CHARS,
            root,
          );
        }

        return await truncateOutput(`${lines.length} matches for "${pattern}" in ${targetDir}:\n\n${output.trim()}`, MAX_OUTPUT_CHARS, root);

      } catch (err) {
        // rg returns exit code 1 for "no matches" — that's not an error
        if (err.code === 1) return `No matches for "${pattern}" in ${targetDir}`;

        // rg not installed — fall back to grep (execFile rejects with ENOENT
        // when the binary is missing; exec used to surface 127).
        if (err.code === 127 || err.code === 'ENOENT' || err.message.includes('not found')) {
          log.warn('ripgrep not available, falling back to grep');
          try {
            // No-shell fallback — same injection-safe contract as the rg path.
            // BSD grep (macOS) lets a later --include override earlier
            // --exclude flags, so `--include=*` silently disabled the
            // transcript exclusions. Pass --include only when the caller
            // filters, before the excludes, and post-filter as
            // defense-in-depth below.
            const grepArgs = [
              '-rn',
              ...(include ? ['--include=' + include] : []),
              '--exclude=CONVERSATION.md',
              '--exclude=CONVERSATION.archive.lz4',
              '--exclude-dir=.conversation-history',
              '--exclude-dir=.tool-results',
              '--exclude-dir=.codebase',
              '--',
              pattern,
              fullPath,
            ];
            const { stdout } = await execFileAsync('grep', grepArgs, {
              cwd: root,
              maxBuffer: 1024 * 1024,
              timeout: 30_000,
            });
            const output = await stripRootPrefixes(stdout, root);
            const filtered = output.trim().split('\n').filter((line) => {
              const matchPath = line.split(':', 1)[0];
              return matchPath
                && !isAgentTranscriptPath(root, matchPath)
                && !isAgentToolResultPath(root, matchPath);
            }).join('\n');
            if (!filtered) return `No matches for "${pattern}" in ${targetDir}`;
            return await truncateOutput(`Matches for "${pattern}":\n\n${filtered}`, MAX_OUTPUT_CHARS, root);
          } catch (grepErr) {
            if (grepErr.code === 1) return `No matches for "${pattern}" in ${targetDir}`;
            return `Search error: ${grepErr.message}`;
          }
        }

        return `Search error: ${err.message}`;
      }
    },

    /**
     * Search the web via Tavily API.
     */
    async web_search({ query, max_results }, signal) {
      if (!query || typeof query !== 'string') {
        return 'Error: "query" parameter is required and must be a string.';
      }

      const apiKey = env.TAVILY_API_KEY;
      if (!apiKey) {
        return 'Error: TAVILY_API_KEY not configured. Web search is unavailable.';
      }

      const numResults = Math.min(Math.max(max_results || 5, 1), 10);

      try {
        signal?.throwIfAborted();
        const result = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: apiKey,
            query,
            max_results: numResults,
            include_answer: true,
          }),
          signal,
        }, {
          attempts: 1,
          timeoutMs: 30_000,
          // Keep Stop and the deadline active through JSON/error body reads.
          readResponse: async (res) => res.ok
            ? { data: await res.json() }
            : { error: `Error: Tavily API returned ${res.status}: ${(await res.text()).slice(0, 200)}` },
        });
        if (result.error) return result.error;
        const { data } = result;

        // Format results for the agent
        const parts = [];
        if (data.answer) {
          parts.push(`Answer: ${data.answer}\n`);
        }

        for (const r of data.results || []) {
          parts.push(`[${r.title}](${r.url})\n${r.content || '(no excerpt)'}\n`);
        }

        return await truncateOutput(parts.join('\n') || 'No results found.', MAX_OUTPUT_CHARS, root);

      } catch (err) {
        if (signal?.aborted) return 'Error: Web search stopped.';
        return `Error searching web: ${err.message}`;
      }
    },

    /**
     * Fetch a web page and return its content as markdown.
     */
    async web_read({ url }) {
      if (!url || typeof url !== 'string') {
        return 'Error: "url" parameter is required and must be a string.';
      }

      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return 'Error: URL must start with http:// or https://';
      }

      // Per-session cache key (audit B1): a process-global key let one
      // tenant's fetched content answer another tenant's request.
      const cacheKey = `${sessionId || 'anon'}::${url}`;
      const cached = getCachedWebRead(cacheKey);
      if (cached !== null) return cached;

      try {
        // SSRF guard (audit B1): resolve and reject private/link-local/
        // loopback/metadata targets, and re-validate every redirect hop —
        // the old redirect:'follow' fetch reached everything the shell
        // egress guard exists to block.
        const { res, readBody } = await guardedFetch(url, {
          headers: {
            'User-Agent': 'Codebase/1.0 (AI App Builder)',
            'Accept': 'text/html, application/xhtml+xml, text/plain',
          },
          timeoutMs: 30_000,
          maxBytes: 2_000_000,
        });

        if (!res.ok) {
          return `Error: HTTP ${res.status} fetching ${url}`;
        }

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('text/') && !contentType.includes('html') && !contentType.includes('json')) {
          return `Error: URL returned non-text content (${contentType}). web_read only handles HTML/text pages.`;
        }

        const html = (await readBody()).toString('utf-8');

        // Convert HTML to markdown
        const TurndownService = (await import('turndown')).default;
        const turndown = new TurndownService({
          headingStyle: 'atx',
          codeBlockStyle: 'fenced',
        });
        // Remove script, style, nav, footer, ads
        turndown.remove(['script', 'style', 'nav', 'footer', 'iframe', 'noscript']);

        let markdown = turndown.turndown(html);

        // Truncate
        const MAX_WEB_READ_CHARS = 50_000;
        if (markdown.length > MAX_WEB_READ_CHARS) {
          markdown = markdown.slice(0, MAX_WEB_READ_CHARS) + '\n\n--- CONTENT TRUNCATED ---';
        }

        const result = `# ${url}\n\n${markdown}`;

        cacheWebRead(cacheKey, result);

        return result;
      } catch (err) {
        if (err.name === 'AbortError') return `Error: Timeout fetching ${url} (30s limit)`;
        return `Error fetching ${url}: ${err.message}`;
      }
    },
  };
}
