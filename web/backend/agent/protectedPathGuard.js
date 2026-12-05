/**
 * Protected-path guard for the shell tool.
 *
 * The validator (codex/buildValidator.js) detects deleted scaffold files
 * AFTER `npm run build` completes — by then the agent has already corrupted
 * the project. This module is the pre-flight check: it inspects every shell
 * command before it runs and refuses destructive operations against the
 * scaffold's structural files.
 *
 * Protection sources (merged in order, deduped):
 *   1. UNIVERSAL_PROTECTED — package.json, tsconfig*.json, .git, AGENTS.md,
 *      RULES.md.
 *   2. RULES.md `## Scaffold Invariants` section (read at runtime)
 *   3. The scaffold's manifest entryFiles + guardedFiles, from the registry
 *      (the source scaffold) AND from the project's own cloned copy, so a
 *      legacy project without a manifest still gets its scaffold's list and
 *      a project whose manifest grew keeps the extra entries.
 *   4. FRAMEWORK_ESSENTIALS[manifest.framework] — framework-specific files
 *      we always protect even if a scaffold's lists were loosened. Catches
 *      things like Next.js App Router specials that the agent should always
 *      edit rather than delete.
 *
 * The guard is shape-agnostic: it doesn't care whether a file currently
 * exists. If a path matches a protected pattern, deletion of that path is
 * refused. If the file isn't there, the agent's shell command was a no-op
 * anyway.
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md
 */

import { promises as fsp } from 'fs';
import path from 'path';
import { glob } from 'glob';
import { parseProtectedFiles } from '../lib/rulesParser.js';
import { loadProjectManifest } from './scaffoldManifest.js';
import { isReservedInstructionPath } from './tools/shared.js';
import { getScaffold } from '../services/scaffoldRegistry.js';

// Framework-specific files we ALWAYS protect when a project of that family
// is detected — even if RULES.md doesn't list them. These catch the exact
// pattern from the original incident (agent deleting app/error.tsx,
// app/not-found.tsx, app/global-error.tsx after a failed build).
//
// Multiple extensions per slot because scaffolds can be ts/tsx/js/jsx/mjs.
const FRAMEWORK_ESSENTIALS = {
  // Next.js App Router specials — Next allows their absence at build time,
  // so the post-build validator can't rely on existence to flag deletion.
  // The pre-flight guard is the only layer that can stop the agent from
  // deleting a working error page after a build failure.
  nextjs: [
    'app/layout.{tsx,jsx,ts,js,mdx}',
    'app/page.{tsx,jsx,ts,js,mdx}',
    'app/error.{tsx,jsx,ts,js}',
    'app/not-found.{tsx,jsx,ts,js}',
    'app/global-error.{tsx,jsx,ts,js}',
    'app/template.{tsx,jsx,ts,js}',
    'app/loading.{tsx,jsx,ts,js}',
    'app/route.{ts,js}',
    'next.config.{ts,js,mjs,cjs}',
    'middleware.{ts,js}',
  ],
  // React (Vite-style): src/main + src/App + index.html + config
  react: [
    'index.html',
    'src/main.{tsx,jsx,ts,js}',
    'src/App.{tsx,jsx,ts,js}',
    'vite.config.{ts,js,mjs,cjs}',
  ],
  // Vanilla static — index.html is the browser entry, src/main.js is the
  // module entry. Both are wired into the page load. Deleting either
  // breaks the project; editing freely is allowed (the guard refuses
  // deletion only). The validator's RULES.md may intentionally omit
  // these from existence-checks (vanilla allows rewriting entry files
  // every turn) — but the shell guard treats deletion as always wrong.
  vanilla: [
    'index.html',
    'src/main.{js,mjs,ts}',
  ],
};

// Manifest `framework` → FRAMEWORK_ESSENTIALS family. The Vite game
// frameworks (phaser-vite, threejs-vite) have no family: every file they
// cannot lose is already in their manifest's entryFiles.
const ESSENTIALS_BY_FRAMEWORK = {
  'nextjs-app-router': 'nextjs',
  'nextjs-app-router-turborepo': 'nextjs',
  'react-vite': 'react',
  'vanilla-html-js': 'vanilla',
  'threejs-vanilla': 'vanilla',
};

// Always protected, regardless of scaffold or framework.
const UNIVERSAL_PROTECTED = [
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'tsconfig.json',
  'tsconfig.node.json',
  'tsconfig.app.json',
  'RULES.md',
  'AGENTS.md',
  '.git',
  '.git/**',
  '.gitignore',
  '.codebase',
  '.codebase/**',
  '.codebase-metadata.json',
];

/**
 * Expand a brace pattern like `app/{layout,page}.{tsx,jsx}` into its
 * concrete set of paths. Single-level expansion is enough for our needs;
 * we do not try to be a full bash glob.
 */
function expandBraces(pattern) {
  // Recursive expansion: pick the first {a,b,c} group and expand it.
  const m = pattern.match(/^([^{]*)\{([^{}]+)\}(.*)$/);
  if (!m) return [pattern];
  const [, head, options, tail] = m;
  const out = [];
  for (const opt of options.split(',')) {
    for (const expanded of expandBraces(`${head}${opt}${tail}`)) {
      out.push(expanded);
    }
  }
  return out;
}

/**
 * Build the full protected-path set for a project.
 *
 * @param {object} input
 * @param {string} input.projectRoot - Absolute path to project root
 * @param {string} [input.scaffoldId] - e.g. 'scaffold-next'
 * @returns {Promise<Set<string>>} Set of POSIX-normalized relative paths
 */
export async function loadProtectedPaths({ projectRoot, scaffoldId }) {
  const out = new Set();

  // 1. Universal protections, always applied.
  for (const p of UNIVERSAL_PROTECTED) out.add(normalizePath(p));

  // 2. RULES.md (per-project source of truth).
  try {
    const rulesPath = path.join(projectRoot, 'RULES.md');
    const content = await fsp.readFile(rulesPath, 'utf-8');
    const parsed = parseProtectedFiles(content);
    if (parsed) {
      for (const p of parsed) out.add(normalizePath(p));
    }
  } catch {
    // RULES.md missing — fine, fall through to scaffold defaults.
  }

  // 3. The scaffold's manifest lists — from the registry (the scaffold as
  // shipped) and from the project's own cloned copy (which may have grown).
  // Both are unioned so a legacy project with no manifest and a project
  // whose manifest was extended are each fully covered.
  const scaffoldManifest = getScaffold(scaffoldId)?.manifest || null;
  let projectManifest = null;
  try {
    projectManifest = await loadProjectManifest(projectRoot);
  } catch {
    // Manifest missing/invalid — the registry copy still applies.
  }
  for (const manifest of [scaffoldManifest, projectManifest]) {
    for (const listName of ['entryFiles', 'guardedFiles']) {
      for (const p of manifest?.[listName] || []) out.add(normalizePath(p));
    }
  }

  // 4. Framework essentials — always added on top of scaffold + RULES.
  // These cover Next.js / React / vanilla files that the agent
  // should NEVER delete even when a scaffold author forgot to list them.
  const framework = scaffoldManifest?.framework || projectManifest?.framework || null;
  const fw = framework ? ESSENTIALS_BY_FRAMEWORK[framework] : null;
  if (fw && FRAMEWORK_ESSENTIALS[fw]) {
    for (const pattern of FRAMEWORK_ESSENTIALS[fw]) {
      for (const expanded of expandBraces(pattern)) {
        out.add(normalizePath(expanded));
      }
    }
  }

  return out;
}

function normalizePath(p) {
  // Strip leading `./`, normalize slashes, drop trailing slash unless it's just '.'
  return p.replace(/^\.\/+/, '').replace(/\\/g, '/').replace(/\/+$/, '');
}

/**
 * Tokenize a single shell command into argv-style tokens.
 * Honors single and double quotes and backslash escapes. Does NOT do
 * variable expansion, command substitution, or globbing — those happen
 * downstream during glob-resolution.
 */
export function tokenizeShell(command) {
  const tokens = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      else current += ch;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      else if (ch === '\\' && i + 1 < command.length) {
        current += command[++i];
      } else current += ch;
      continue;
    }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '\\' && i + 1 < command.length) {
      current += command[++i];
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) { tokens.push(current); current = ''; }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

/** Shells that take a whole command line as a single `-c` argument. */
const NESTED_SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);

/** Guards against pathological nesting in hand-crafted input. */
const MAX_NEST_DEPTH = 4;

/**
 * Index of the `)` closing a `$(` that starts at `open`, or -1 if unbalanced.
 * Tracks nesting and quotes so `$(echo "a)b")` doesn't close early.
 */
function matchSubstitution(command, open) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = open + 1; i < command.length; i++) {
    const ch = command[i];
    if (inSingle) { if (ch === "'") inSingle = false; continue; }
    if (inDouble) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === '\\') { i++; continue; }
    if (ch === '(') { depth++; continue; }
    if (ch === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/**
 * The script a segment hands to a nested shell, e.g. `bash -c 'rm x'` → `rm x`.
 * Returns null when the segment isn't a nested shell invocation.
 */
function nestedShellScript(segment) {
  const tokens = tokenizeShell(segment);
  if (tokens.length === 0) return null;
  if (!NESTED_SHELLS.has(tokens[0].split('/').pop())) return null;
  for (let i = 1; i < tokens.length; i++) {
    // Bare `-c` and bundled forms like `-lc`.
    if (tokens[i] === '-c' || /^-[a-z]*c$/.test(tokens[i])) {
      return tokens[i + 1] ?? null;
    }
  }
  return null;
}

/**
 * Split a command line into segments at logical operators (;, &&, ||),
 * pipes (|), background (&) and newlines. Each segment gets inspected
 * independently. Honors quotes.
 *
 * Command substitutions and nested `sh -c` scripts are expanded into extra
 * segments: both run commands the surrounding segment's own tokens don't
 * show, so `echo x && bash -c 'rm pkg'` must not read as a lone `echo`.
 */
export function splitSegments(command, depth = 0) {
  const segments = [];
  const nested = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;

  const flush = () => {
    if (current.trim()) segments.push(current.trim());
    current = '';
  };

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    const next = command[i + 1];
    if (inSingle) {
      current += ch;
      if (ch === "'") inSingle = false;
      continue;
    }
    // Substitution is live everywhere except inside single quotes — including
    // inside double quotes, so this is checked before the inDouble branch.
    if (ch === '$' && next === '(') {
      const close = matchSubstitution(command, i);
      if (close !== -1) {
        nested.push(command.slice(i + 2, close));
        current += command.slice(i, close + 1);
        i = close;
        continue;
      }
    }
    if (ch === '`') {
      const close = command.indexOf('`', i + 1);
      if (close !== -1) {
        nested.push(command.slice(i + 1, close));
        current += command.slice(i, close + 1);
        i = close;
        continue;
      }
    }
    if (inDouble) {
      current += ch;
      if (ch === '"') inDouble = false;
      else if (ch === '\\' && next) { current += next; i++; }
      continue;
    }
    if (ch === "'") { inSingle = true; current += ch; continue; }
    if (ch === '"') { inDouble = true; current += ch; continue; }
    if (ch === '\\' && next) { current += ch + next; i++; continue; }
    // A newline separates commands exactly like `;` does. Without this a
    // heredoc-style blob hid every command after the first line.
    if (ch === ';' || ch === '\n' || ch === '\r') { flush(); continue; }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flush(); i++; continue;
    }
    if (ch === '&') {
      // Background operator, but not the fd-redirect forms `2>&1` / `&>file`.
      if (command[i - 1] === '>' || next === '>') { current += ch; continue; }
      flush(); continue;
    }
    if (ch === '|') { flush(); continue; }
    current += ch;
  }
  flush();

  if (depth < MAX_NEST_DEPTH) {
    for (const seg of segments.slice()) {
      const inner = nestedShellScript(seg);
      if (inner) nested.push(inner);
    }
    for (const inner of nested) {
      for (const s of splitSegments(inner, depth + 1)) {
        if (!segments.includes(s)) segments.push(s);
      }
    }
  }
  return segments;
}

const REMOVE_COMMANDS = new Set(['rm', 'rmdir', 'unlink']);

// Flag prefixes that we should skip when extracting target paths.
function isFlag(token) {
  if (!token) return false;
  if (token === '--') return true;
  return token.startsWith('-');
}

/** The whole project tree: `.` at the root, `rm -rf /build`, `rm -rf "$PWD"`. */
const ROOT_TARGET = '.';
/** A target naming a shell variable the guard cannot expand. */
const UNEXPANDED_TARGET = '$';
/** The sandbox mounts the project at /build (agentShellSandbox.js). */
const CONTAINER_PROJECT_ROOT = '/build';

const PWD_PREFIX_RE = /^\$(?:\{PWD\}|PWD)(?=\/|$)/;
const SHELL_VARIABLE_RE = /\$(?:\{[^}]*\}|[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?!$-])/;

/**
 * Resolve target tokens to POSIX paths relative to projectRoot, expanding
 * globs. Relative targets resolve against the command's working directory,
 * `$PWD` is that directory, and /build container paths map onto the project
 * root. A target that is the root itself becomes ROOT_TARGET; one holding a
 * variable the guard cannot expand becomes UNEXPANDED_TARGET. Targets that
 * resolve OUTSIDE the root are skipped — the host filesystem is the egress
 * and secret guards' jurisdiction, not the scaffold-protection list's.
 */
async function resolveTargets(targetTokens, projectRoot, cwd = projectRoot) {
  const out = [];
  for (const raw of targetTokens) {
    if (!raw) continue;
    let t = raw.replace(/\\/g, '/').replace(PWD_PREFIX_RE, cwd.replace(/\\/g, '/'));
    // `$(...)` / backticks are the substitution check's business.
    if (!/\$\(|`/.test(t) && SHELL_VARIABLE_RE.test(t)) {
      out.push(UNEXPANDED_TARGET);
      continue;
    }
    if (t === CONTAINER_PROJECT_ROOT || t.startsWith(`${CONTAINER_PROJECT_ROOT}/`)) {
      t = path.join(projectRoot, t.slice(CONTAINER_PROJECT_ROOT.length));
    }
    const resolved = path.resolve(cwd, t);
    const rel = path.relative(projectRoot, resolved).replace(/\\/g, '/');
    if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) continue;
    if (!rel) {
      out.push(ROOT_TARGET);
      continue;
    }
    t = rel;

    const hasMagic = /[*?[\]{}]/.test(t);
    if (!hasMagic) {
      out.push(normalizePath(t));
      continue;
    }
    try {
      const matches = await glob(t, {
        cwd: projectRoot,
        dot: true,
        nodir: false,
      });
      for (const m of matches) out.push(normalizePath(m));
    } catch {
      // Glob errored — treat the literal as a target so we err on the
      // safe side (refuse if the literal pattern matches a protected
      // path — possible only if a literal contains exact protected
      // path). Otherwise skip.
      out.push(normalizePath(t));
    }
  }
  return out;
}

/**
 * Decide whether `target` is a protected path under `protectedPaths`.
 * A target matches if it equals a protected path, or if a protected path
 * is a prefix of the target (subtree under a protected directory) or vice
 * versa (the target is a parent dir whose subtree contains a protected
 * file — `rm -rf app/` when `app/page.tsx` is protected).
 */
function isProtected(target, protectedPaths) {
  if (!target) return false;
  // The whole tree, or a target we could not expand, may hold anything.
  if (target === ROOT_TARGET || target === UNEXPANDED_TARGET) {
    for (const p of protectedPaths) if (p) return p;
    return null;
  }
  const t = normalizePath(target);
  for (const p of protectedPaths) {
    if (!p) continue;
    if (t === p) return p;
    if (p.endsWith('/**') && (t === p.slice(0, -3) || t.startsWith(p.slice(0, -3) + '/'))) {
      return p;
    }
    // target is parent of a protected path → blocking removal of parent
    // would also remove the protected child.
    if (p.startsWith(t + '/')) return p;
    // target is a child under a protected dir
    if (t.startsWith(p + '/')) return p;
  }
  return null;
}

// ─── Reserved instruction destinations ─────────────────────────────────
// Reserved instruction files (AGENTS.md, CONTEXT.md, .codex, lib/contract…)
// are loaded back into the next turn's system prompt, so a shell write to
// one is a persistent prompt injection. Destinations are resolved through
// planted symlinks and directory aliases and compared case-insensitively.

const MAX_LINK_HOPS = 40;

/** Follow symlinks on the final component (including dangling ones), then
 *  realpath the deepest existing ancestor. Returns an absolute path. */
async function resolveDestination(absPath) {
  let current = absPath;
  for (let hop = 0; hop < MAX_LINK_HOPS; hop++) {
    const stat = await fsp.lstat(current).catch(() => null);
    if (!stat?.isSymbolicLink()) break;
    const target = await fsp.readlink(current).catch(() => null);
    if (target === null) break;
    current = path.resolve(path.dirname(current), target);
  }
  let ancestor = current;
  const rest = [];
  while (ancestor !== path.dirname(ancestor)) {
    try {
      const real = await fsp.realpath(ancestor);
      return path.join(real, ...rest.reverse());
    } catch {
      rest.push(path.basename(ancestor));
      ancestor = path.dirname(ancestor);
    }
  }
  return current;
}

async function reservedDestinationHit(token, projectRoot, cwd) {
  if (!token) return null;
  const t = token.replace(/\\/g, '/');
  // A destination built by expansion can't be resolved statically.
  if (/[$`]/.test(t)) return null;
  const candidates = /[*?[\]{}]/.test(t)
    ? (await glob(t, { cwd, dot: true, absolute: true }).catch(() => [])).concat(path.resolve(cwd, t))
    : [path.resolve(cwd, t)];
  const realRoot = await fsp.realpath(projectRoot).catch(() => path.resolve(projectRoot));
  for (const abs of candidates) {
    const lexical = path.relative(path.resolve(projectRoot), abs);
    const real = path.relative(realRoot, await resolveDestination(abs));
    const hit = isReservedInstructionPath(lexical) || isReservedInstructionPath(real);
    if (hit) return { reason: 'reserved-instruction', target: token, matched: hit };
  }
  return null;
}

/** Redirect destinations in a token list: `> f`, `>>f`, `1>f`, `&>f`, `>|f`. */
function redirectTargets(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const idx = tok.lastIndexOf('>');
    if (idx < 0) continue;
    let target = tok.slice(idx + 1).replace(/^\|/, '');
    if (!target) target = tokens[i + 1] || '';
    if (/^&\d*-?$/.test(target)) continue; // fd duplication, e.g. 2>&1
    out.push(target.replace(/^&/, ''));
  }
  return out;
}

/** Drop redirect operators (and their detached targets) from an argv. */
function withoutRedirects(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (/[<>]/.test(tok)) {
      if (/[<>]\|?$/.test(tok)) i++; // `> file` / `< file`: skip the target too
      continue;
    }
    out.push(tok);
  }
  return out;
}

/** Destinations of cp/mv/ln/install: `-t DIR`, `--target-directory=DIR`, or
 *  the last operand; when that is a directory, each source's basename in it. */
function copyLikeDestinations(args) {
  const operands = [];
  let targetDir = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-t' || a === '--target-directory') { targetDir = args[++i]; continue; }
    if (a.startsWith('--target-directory=')) { targetDir = a.slice('--target-directory='.length); continue; }
    if (isFlag(a)) continue;
    operands.push(a);
  }
  const sources = targetDir ? operands : operands.slice(0, -1);
  const dest = targetDir ?? (operands.length >= 2 ? operands[operands.length - 1] : null);
  if (!dest) return { sources: operands, dests: [] };
  const dests = [dest, ...sources.map((src) => path.join(dest, path.basename(src)))];
  return { sources, dests };
}

async function inspectReservedDestinations(tokens, projectRoot, cwd) {
  for (const target of redirectTargets(tokens)) {
    const hit = await reservedDestinationHit(target, projectRoot, cwd);
    if (hit) return hit;
  }
  let cmdIdx = 0;
  while (tokens[cmdIdx] && /^[A-Z_][A-Z0-9_]*=/i.test(tokens[cmdIdx])) cmdIdx++;
  const cmd = (tokens[cmdIdx] || '').split('/').pop();
  const args = withoutRedirects(tokens.slice(cmdIdx + 1));
  let targets = [];
  if (cmd === 'tee') {
    targets = args.filter((t) => !isFlag(t));
  } else if (cmd === 'cp' || cmd === 'install') {
    targets = copyLikeDestinations(args).dests;
  } else if (cmd === 'mv') {
    const { sources, dests } = copyLikeDestinations(args);
    targets = [...sources, ...dests];
  } else if (cmd === 'ln') {
    // Linking either way creates a writable alias of a reserved file.
    const { sources, dests } = copyLikeDestinations(args);
    targets = [...sources, ...dests];
  } else if (cmd === 'sed' && args.some((t) => t === '-i' || t.startsWith('-i') || t === '--in-place')) {
    targets = args.filter((t) => !isFlag(t) && !/^s[/|#]/.test(t));
  } else if (cmd === 'dd') {
    targets = args.filter((t) => t.startsWith('of=')).map((t) => t.slice(3));
  }
  for (const target of targets) {
    const hit = await reservedDestinationHit(target, projectRoot, cwd);
    if (hit) return hit;
  }
  return null;
}

/**
 * Detect destructive command patterns and surface the protected paths
 * they'd touch. Returns null if the command is fine.
 *
 * Patterns covered:
 *   - rm / rmdir / unlink (any flags, any number of targets, glob or literal)
 *   - git rm (with or without --cached: --cached only stages the removal but
 *     also removes the working file unless --cached is used; we still warn)
 *   - find <dir> -delete / find <dir> -exec rm
 *   - xargs rm
 *   - mv <protected> <anywhere> (effectively a delete from the project tree)
 *   - Truncate redirects: `> path`, `: > path`, `cp /dev/null path`,
 *     `truncate -s 0 path`
 */
async function inspectSegment(segment, projectRoot, protectedPaths, cwd = projectRoot) {
  const tokens = tokenizeShell(segment);
  if (tokens.length === 0) return null;

  const reservedHit = await inspectReservedDestinations(tokens, projectRoot, cwd);
  if (reservedHit) return reservedHit;

  // ─── Truncation redirects (anywhere in the segment) ────────────────────
  // `> path` truncates `path` to zero bytes. Same for `>> path` (append),
  // but appending to a protected file is allowed — the file isn't deleted.
  // We also catch `: > path` and `> path` standalone.
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // Distinguish > (truncate) from >> (append) and >& / >&n (fd redirect).
    if (tok === '>' || tok === '>|') {
      const target = tokens[i + 1];
      if (target) {
        const resolved = await resolveTargets([target], projectRoot, cwd);
        for (const r of resolved) {
          // Output redirected to a variable path (a log file) is not a
          // destructive command; only named protected targets refuse.
          if (r === UNEXPANDED_TARGET) continue;
          const hit = isProtected(r, protectedPaths);
          if (hit) return { reason: 'truncate-redirect', target: r, matched: hit };
        }
      }
    }
    // Inline `>path` (no space) — common in scripts.
    if (/^>[^>&]/.test(tok)) {
      const target = tok.slice(1);
      const resolved = await resolveTargets([target], projectRoot, cwd);
      for (const r of resolved) {
        if (r === UNEXPANDED_TARGET) continue;
        const hit = isProtected(r, protectedPaths);
        if (hit) return { reason: 'truncate-redirect', target: r, matched: hit };
      }
    }
  }

  // ─── Command-specific patterns ─────────────────────────────────────────
  let cmd = tokens[0];
  let args = tokens.slice(1);

  // Strip env-var prefix tokens like `FOO=bar BAZ=qux <command>`.
  while (cmd && /^[A-Z_][A-Z0-9_]*=/i.test(cmd)) {
    cmd = args.shift();
    if (!cmd) return null;
  }

  // A substitution's output is unknowable statically, so a destructive command
  // containing one can't be cleared by reading its literal args — the targets
  // of `rm $(echo package.json)` don't appear as tokens at all. Same stance as
  // `xargs rm`: refuse only when the segment text names a protected path.
  if (
    (REMOVE_COMMANDS.has(cmd) || cmd === 'mv' || (cmd === 'git' && args[0] === 'rm')) &&
    /\$\(|`/.test(segment)
  ) {
    for (const p of protectedPaths) {
      if (segment.includes(p)) {
        return { reason: 'substitution', target: p, matched: p };
      }
    }
  }

  // `git rm [--cached] [-r] [-f] <paths>` — without --cached, the working
  // file is removed. With --cached, the file is unstaged but stays on
  // disk — still suspicious; we refuse to keep the agent from ratcheting
  // toward a pure `rm`. The validator will yell either way if a protected
  // file goes missing from git.
  // In-place writers that destroy protected file contents without an `rm`:
  // `tee <path>` (overwrites unless -a), `sed -i` (rewrites in place), and
  // `dd of=<path>`. These were covered by neither the remove list nor the
  // truncate-redirect scan (audit B4).
  if (cmd === 'tee') {
    const fileArgs = args.filter((t) => !isFlag(t));
    const appendOnly = args.some((t) => t === '-a' || t === '--append');
    if (!appendOnly) {
      const targets = await resolveTargets(fileArgs, projectRoot, cwd);
      for (const t of targets) {
        const hit = isProtected(t, protectedPaths);
        if (hit) return { reason: 'overwrite', target: t, matched: hit };
      }
    }
  }
  if (cmd === 'sed' && args.some((t) => t === '-i' || t.startsWith('-i.') || t === '--in-place')) {
    const fileArgs = args.filter((t) => !isFlag(t) && !/^s[/|#]/.test(t) && !t.includes('/;'));
    const targets = await resolveTargets(fileArgs, projectRoot, cwd);
    for (const t of targets) {
      const hit = isProtected(t, protectedPaths);
      if (hit) return { reason: 'overwrite', target: t, matched: hit };
    }
  }
  if (cmd === 'dd') {
    const ofArg = args.find((t) => t.startsWith('of='));
    if (ofArg) {
      const targets = await resolveTargets([ofArg.slice(3)], projectRoot, cwd);
      for (const t of targets) {
        const hit = isProtected(t, protectedPaths);
        if (hit) return { reason: 'overwrite', target: t, matched: hit };
      }
    }
  }

  if (cmd === 'git' && args[0] === 'rm') {
    const fileArgs = args.slice(1).filter((t) => !isFlag(t));
    const targets = await resolveTargets(fileArgs, projectRoot, cwd);
    for (const t of targets) {
      const hit = isProtected(t, protectedPaths);
      if (hit) return { reason: 'git-rm', target: t, matched: hit };
    }
    return null;
  }

  // rm / rmdir / unlink
  if (REMOVE_COMMANDS.has(cmd)) {
    const fileArgs = args.filter((t) => !isFlag(t));
    const targets = await resolveTargets(fileArgs, projectRoot, cwd);
    for (const t of targets) {
      const hit = isProtected(t, protectedPaths);
      if (hit) return { reason: cmd, target: t, matched: hit };
    }
    return null;
  }

  // mv <src> <dst> — deletes src from its current location. We refuse if
  // src is protected, regardless of where dst is. Protected files should
  // not be relocated by the agent.
  if (cmd === 'mv') {
    const fileArgs = args.filter((t) => !isFlag(t));
    if (fileArgs.length >= 2) {
      // Last arg is destination, rest are sources.
      const sources = fileArgs.slice(0, -1);
      const targets = await resolveTargets(sources, projectRoot, cwd);
      for (const t of targets) {
        const hit = isProtected(t, protectedPaths);
        if (hit) return { reason: 'mv', target: t, matched: hit };
      }
    }
    return null;
  }

  // cp /dev/null <path> — zero out a file.
  if (cmd === 'cp' && (args[0] === '/dev/null' || args.includes('/dev/null'))) {
    const fileArgs = args.filter((t) => !isFlag(t) && t !== '/dev/null');
    const targets = await resolveTargets(fileArgs, projectRoot, cwd);
    for (const t of targets) {
      const hit = isProtected(t, protectedPaths);
      if (hit) return { reason: 'cp-devnull', target: t, matched: hit };
    }
    return null;
  }

  // truncate -s 0 <path>
  if (cmd === 'truncate') {
    const fileArgs = args.filter((t) => !isFlag(t) && !/^\d+$/.test(t));
    const targets = await resolveTargets(fileArgs, projectRoot, cwd);
    for (const t of targets) {
      const hit = isProtected(t, protectedPaths);
      if (hit) return { reason: 'truncate', target: t, matched: hit };
    }
    return null;
  }

  // find <dir> ... -delete  (or  -exec rm ... {})
  if (cmd === 'find') {
    const hasDelete = args.includes('-delete');
    const execIdx = args.indexOf('-exec');
    const isExecRm = execIdx >= 0 && args[execIdx + 1] === 'rm';
    if (hasDelete || isExecRm) {
      // Find roots are the path-like args before the first option; with
      // none, find walks its working directory.
      const findRoots = [];
      for (const t of args) {
        if (t.startsWith('-')) break;
        findRoots.push(t);
      }
      if (findRoots.length === 0) findRoots.push('.');
      // For protection, we treat any find-root that contains protected
      // files as a refusal. Resolve the root and check whether any
      // protected path is under it.
      for (const root of await resolveTargets(findRoots, projectRoot, cwd)) {
        if (root === ROOT_TARGET || root === UNEXPANDED_TARGET) {
          const hit = isProtected(root, protectedPaths);
          if (hit) return { reason: 'find-delete', target: root, matched: hit };
          continue;
        }
        const normRoot = normalizePath(root);
        for (const p of protectedPaths) {
          if (p === normRoot || p.startsWith(normRoot + '/')) {
            return { reason: 'find-delete', target: root, matched: p };
          }
        }
      }
    }
    return null;
  }

  // xargs rm — pipe is split out by splitSegments(), but `xargs rm` can
  // appear standalone too. We have no way to know what it'll receive
  // without running the upstream pipeline; we refuse the segment if any
  // of its OWN literal args is a protected path. This is intentionally
  // strict — `xargs rm` is rarely necessary in our agent loop.
  if (cmd === 'xargs') {
    const inner = args[0] === 'rm' || args.find((t) => t === 'rm');
    if (inner) {
      // Pipe input is unknown; refuse if there's a glob hint that targets
      // protected dirs. The simpler stance: all `xargs rm` in segments
      // that mention a protected basename are refused.
      for (const p of protectedPaths) {
        if (segment.includes(p)) {
          return { reason: 'xargs-rm', target: p, matched: p };
        }
      }
    }
    return null;
  }

  return null;
}

/**
 * Inspect a shell command (possibly compound) for destructive operations
 * against protected paths.
 *
 * @param {object} input
 * @param {string} input.command - Raw shell command as the agent issued it
 * @param {string} input.projectRoot - Absolute project path
 * @param {Set<string>} input.protectedPaths - From loadProtectedPaths
 * @returns {Promise<{ refused: boolean, blockedFiles: string[], reason: string, hint: string } | { refused: false }>}
 */
export async function inspectShellCommand({ command, projectRoot, protectedPaths, cwd = projectRoot }) {
  if (!command || typeof command !== 'string') {
    return { refused: false };
  }
  if (!protectedPaths || protectedPaths.size === 0) {
    return { refused: false };
  }
  const segments = splitSegments(command);
  for (const seg of segments) {
    const found = await inspectSegment(seg, projectRoot, protectedPaths, cwd);
    if (found) {
      // A variable target could be anything, protected files included.
      const hit = found.target === UNEXPANDED_TARGET && found.reason !== 'reserved-instruction'
        ? { ...found, reason: 'unexpanded-variable' }
        : found;
      return {
        refused: true,
        blockedFiles: [hit.matched],
        reason: hit.reason,
        hint: hintFor(hit),
      };
    }
  }
  return { refused: false };
}

function hintFor(hit) {
  switch (hit.reason) {
    case 'rm':
    case 'rmdir':
    case 'unlink':
      return `\`${hit.matched}\` is a protected scaffold file. If you want to change its behavior, use \`edit_file\` (or \`write_file\` to fully replace its contents). If your build is failing, address the actual error in the build output instead of removing files — deleting scaffold files almost always makes the failure worse.`;
    case 'git-rm':
      return `\`${hit.matched}\` is a protected scaffold file and \`git rm\` would remove it from the working tree. Use \`edit_file\` if you need to change it, or leave it alone if it's not relevant to your current task.`;
    case 'overwrite':
      return `\`${hit.matched}\` is a protected scaffold file and this command would overwrite its contents in place. Edit application files instead; scaffold files must keep their canonical contents.`;
    case 'mv':
      return `\`${hit.matched}\` is a protected scaffold file and \`mv\` would relocate it. Scaffold files must stay at their canonical paths so the validator and dev server can find them.`;
    case 'cp-devnull':
    case 'truncate':
    case 'truncate-redirect':
      return `Truncating \`${hit.matched}\` to zero bytes is equivalent to deletion for build purposes. Use \`edit_file\` to update the file's contents instead.`;
    case 'find-delete':
      return `\`find\` would recurse into \`${hit.matched}\` and delete protected scaffold files. Scope your removal to non-scaffold paths (e.g. \`dist/\`, \`.next/\`, \`node_modules/\`).`;
    case 'substitution':
      return `This command builds its targets with a shell substitution, so what it would delete can't be checked in advance — and the segment mentions \`${hit.matched}\`, a protected scaffold file. Name the files you want to remove literally, and leave scaffold files alone.`;
    case 'reserved-instruction':
      return `\`${hit.matched}\` holds system instructions for the agent and cannot be written, copied over, moved, or linked by shell commands. Put project notes in app files instead.`;
    case 'unexpanded-variable':
      return `This command deletes or overwrites a path built from a shell variable, which can't be checked in advance, and the project has protected scaffold files such as \`${hit.matched}\`. Name the files literally instead.`;
    case 'xargs-rm':
      return `An \`xargs rm\` pipeline that mentions \`${hit.matched}\` is too risky — its inputs are not auditable in advance. Remove specific files explicitly, and never include scaffold files.`;
    default:
      return `\`${hit.matched}\` is a protected scaffold file and your command would damage it. Use \`edit_file\` or \`write_file\` instead.`;
  }
}

/**
 * Coarse, conservative test for whether a shell command would delete, move,
 * truncate, or otherwise structurally remove files. Intended for the
 * FAIL-CLOSED path: when the precise protected-path guard *throws*, callers
 * use this to refuse clearly-destructive commands rather than executing them
 * blind. Deliberately broad on the destructive verbs and quiet on
 * read/build/test commands so a guard bug never silently allows `rm app/x`.
 *
 * @param {string} command
 * @returns {boolean}
 */
const DESTRUCTIVE_CMD_RX =
  /(?:^|[;&|]|\bsudo\b\s+|\bxargs\b\s+|-exec\s+)\s*(?:rm|rmdir|unlink|shred|truncate|dd|mv)\b|\bgit\s+(?:rm|clean)\b|\bfind\b[^;&|]*?-delete\b/i;
export function isPotentiallyDestructiveCommand(command) {
  if (!command || typeof command !== 'string') return false;
  return DESTRUCTIVE_CMD_RX.test(command);
}

/**
 * Convenience: load + inspect in one call. Suitable for the shell-tool hot
 * path; the loader hits the disk once but its result is small and trivial
 * to cache by the caller if hot-path latency matters.
 */
export async function checkShellCommand({ command, projectRoot, scaffoldId, cwd = projectRoot }) {
  const protectedPaths = await loadProtectedPaths({ projectRoot, scaffoldId });
  return await inspectShellCommand({ command, projectRoot, protectedPaths, cwd });
}

/**
 * Build the user-facing error string the shell tool returns to the LLM
 * when a destructive command is refused.
 */
export function formatRefusal(result) {
  return [
    `Error: refusing to run that command — it would damage protected scaffold files.`,
    ``,
    `Blocked: ${result.blockedFiles.join(', ')}`,
    ``,
    result.hint,
    ``,
    `If you genuinely need to remove a non-scaffold file, scope your command so it cannot match a protected path.`,
  ].join('\n');
}
