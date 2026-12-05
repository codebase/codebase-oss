/**
 * Post-build env-var reference scanner.
 *
 * Reads each file the agent touched and finds `process.env.X` references.
 * Returns three lists:
 *   - used:    every env var name the build references
 *   - missing: subset that aren't yet in the project's Secrets tab
 *   - reserved: refs to sandbox-provided vars (NODE_ENV, PORT, etc.) —
 *               filtered out, listed for diagnostics only
 *
 * Drives the workspace "you need to set these keys" banner. Runs after
 * every successful build via completionHandlers; emits a WS event the
 * frontend listens for. Doesn't block the build.
 *
 * Pattern coverage (covers ~85% of real code):
 *   process.env.X
 *   process.env['X'] / process.env["X"]
 *   const { X } = process.env / const { X, Y } = process.env
 *   import.meta.env.X (Vite-style)
 *
 * NOT covered (rare enough to skip for v1):
 *   process.env[`PREFIX_${var}`]   — dynamic
 *   process.env[someVar]           — computed
 *   .env file references in setup docs
 */
import { promises as fs } from 'fs';
import path from 'path';

// Match `process.env.STRIPE_KEY` and `process.env['STRIPE_KEY']` and
// `import.meta.env.X` (Vite). Captures the var name in group 1 or 2.
const DOT_RE = /(?:process|import\.meta)\.env\.([A-Z_][A-Z0-9_]*)/g;
const BRACKET_RE = /(?:process|import\.meta)\.env\[\s*['"`]([A-Z_][A-Z0-9_]*)['"`]\s*\]/g;
// `const { X, Y } = process.env` — capture the destructure block, then
// pull out individual UPPER_SNAKE_CASE names.
const DESTRUCT_RE = /(?:const|let|var)\s*\{\s*([^}]+?)\s*\}\s*=\s*(?:process|import\.meta)\.env\b/g;

// Sandbox-provided / framework-internal. We never tell the user to set
// these — they're not user-supplied secrets, they're container env or
// runtime defaults.
const RESERVED_PREFIXES = ['NODE_', 'npm_', 'NPM_', 'NEXT_INTERNAL_', '__NEXT_'];
const RESERVED_EXACT = new Set([
  'PATH', 'HOME', 'PORT', 'PWD', 'USER', 'LANG', 'TERM',
  'SHELL', 'TMPDIR', 'HOSTNAME', 'LD_PRELOAD', 'LD_LIBRARY_PATH',
  'NODE_ENV', 'NODE_OPTIONS', 'CI', 'TZ',
  // Next.js auto-populated build-time runtime
  'VERCEL', 'VERCEL_URL', 'VERCEL_ENV', 'VERCEL_REGION',
  'NEXT_RUNTIME', 'NEXT_PHASE',
]);

function isReserved(name) {
  if (RESERVED_EXACT.has(name)) return true;
  return RESERVED_PREFIXES.some((p) => name.startsWith(p));
}

const SCAN_EXTENSIONS = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', '.svelte', '.vue']);
// Cap individual file reads — agent-written files are typically <50KB,
// but a misbehaving build could write a megabyte log into the tree. Bail
// at 256KB so the scan can't be a DoS vector.
const MAX_FILE_BYTES = 256 * 1024;

/**
 * Scan the project tree for env-var references. Returns:
 *   { used: Set<string>, missing: string[], reserved: Set<string>, byFile: Map<string, Set<string>> }
 *
 * @param {string} projectDir - Absolute path to the project root.
 * @param {string[]} files - Relative paths of files to scan (typically
 *   the `touchedFiles` list from the build).
 * @param {string[]} availableSecrets - Env var names already configured
 *   in the project's Secrets tab. Used to compute `missing`.
 */
export async function scanEnvVarReferences(projectDir, files, availableSecrets = []) {
  const used = new Set();
  const reserved = new Set();
  const byFile = new Map();
  const setSecrets = new Set(availableSecrets);

  for (const rel of files || []) {
    const ext = path.extname(rel).toLowerCase();
    if (!SCAN_EXTENSIONS.has(ext)) continue;
    const abs = path.resolve(projectDir, rel);
    // Defense: stay inside projectDir even if the build wrote ../escape paths.
    if (!abs.startsWith(path.resolve(projectDir) + path.sep)) continue;

    let content;
    try {
      const stat = await fs.stat(abs);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
      content = await fs.readFile(abs, 'utf8');
    } catch {
      continue; // file deleted or unreadable — skip
    }

    const found = new Set();

    // Pattern 1: dot access
    for (const m of content.matchAll(DOT_RE)) {
      const name = m[1];
      if (isReserved(name)) reserved.add(name);
      else { used.add(name); found.add(name); }
    }
    // Pattern 2: bracket access
    for (const m of content.matchAll(BRACKET_RE)) {
      const name = m[1];
      if (isReserved(name)) reserved.add(name);
      else { used.add(name); found.add(name); }
    }
    // Pattern 3: destructured
    for (const m of content.matchAll(DESTRUCT_RE)) {
      // m[1] is the inner identifiers, possibly with renames `X: localName`
      // and trailing commas. Match UPPER_SNAKE_CASE only — the source
      // names from process.env, not the local rebinds.
      //
      // Word boundaries (\b) prevent matching the `S` inside an
      // identifier like `githubSecret`; the `+` quantifier (2+ chars)
      // is belt-and-suspenders against single-letter false positives.
      for (const idMatch of m[1].matchAll(/\b([A-Z_][A-Z0-9_]+)\b/g)) {
        const name = idMatch[1];
        if (isReserved(name)) reserved.add(name);
        else { used.add(name); found.add(name); }
      }
    }

    if (found.size > 0) byFile.set(rel, found);
  }

  const missing = [...used].filter((name) => !setSecrets.has(name)).sort();
  return { used, missing, reserved, byFile };
}
