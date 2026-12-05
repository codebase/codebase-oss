/**
 * Scaffold source-pack generator.
 *
 * Gives the agent a DIGEST of the scaffold it is working in — each file's
 * exports with their signature and one-line doc, a stylesheet's tokens and
 * class names, a page's ids and scripts — so it knows what exists without
 * the whole scaffold pasted into the system prompt. Files that are the
 * few-shot example the scaffold exists to deliver (a game scaffold's
 * reference game, vanilla's `src/main.js`) stay inline in full; everything
 * else is read on demand with `read_file` before it is edited.
 *
 * Why a digest: the vanilla pack alone was ~35 KB of a ~70 KB system
 * prompt (2026-10-02), and the model's planning burst before its first
 * write (~95 s) tracked that size, not the task. A digest of the same files
 * is under 8 KB.
 *
 * The output lives behind the SYSTEM_PROMPT_SCAFFOLD_BOUNDARY sentinel (see
 * prompts/system.js) so the block sits in its own Anthropic cache
 * breakpoint, shared across builds of a given (scaffoldId, version) pair.
 *
 * Reads files from the CLONED project's `projectRoot`, not from the source
 * scaffold under `web/scaffolding/`: the digest reflects the user's current
 * state, deleted files vanish, and the model is never told about a file
 * that does not exist in their project.
 */
import { promises as fsp } from 'fs';
import path from 'path';
import { createLogger } from '../lib/logger.js';
import { allScaffolds, digestOf } from '../services/scaffoldRegistry.js';

const log = createLogger('ScaffoldSourcePack');

/**
 * Default ceiling on the total inlined bytes per scaffold. Anything that
 * exceeds the cap is dropped with a warning so the budget can't silently
 * bloat over time. A scaffold raises it in its manifest (`prompt.digest.
 * byteCap`) when the few-shot reference it ships is worth the room — a game
 * scaffold's complete reference game (11-14 KB) must never be dropped.
 */
const DEFAULT_BYTE_CAP = 12_000;

/**
 * Hard ceiling on inlined REQUIRED bytes once a project has grown past its
 * scaffold's cap (see buildScaffoldSourcePack). 40 KB is ~10K tokens: under
 * 8% of the smallest (128K) context window we route builds to, and the same
 * total the budget test treats as sane for any pack.
 */
const REQUIRED_CEILING_BYTES = 40_000;

/**
 * A scaffold's digest configuration from its manifest (`prompt.digest`):
 * `files` in output order (configs first, then entries, then components and
 * styles so the model reads the structural picture before the detail),
 * `required` files that are never dropped for budget, `inline` files shown
 * whole, optional `treeDirs` and `byteCap`. Null when the scaffold declares
 * no files to digest.
 *
 * @param {string} scaffoldId
 */
function digestConfig(scaffoldId) {
  const config = digestOf(scaffoldId);
  return config && Array.isArray(config.files) && config.files.length > 0 ? config : null;
}

/**
 * package.json keys to keep when trimming. Metadata bloat (description,
 * keywords, author, repository, contributors, homepage, bugs, license,
 * funding, etc.) is dropped — none of it affects what the model needs to
 * know to write working code for this scaffold.
 */
const PACKAGE_JSON_KEEP_KEYS = new Set([
  'name',
  'version',
  'private',
  'type',
  'packageManager',
  'engines',
  'scripts',
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
  'workspaces',
]);

/**
 * Strip package.json down to the keys the model actually needs. Cuts 30-50%
 * off package.json size on most scaffolds with no signal loss.
 *
 * @param {string} raw
 * @returns {string} re-serialized JSON, or the original raw text if parse fails
 */
function trimPackageJson(raw) {
  try {
    const parsed = JSON.parse(raw);
    const trimmed = {};
    for (const key of Object.keys(parsed)) {
      if (PACKAGE_JSON_KEEP_KEYS.has(key)) {
        trimmed[key] = parsed[key];
      }
    }
    return JSON.stringify(trimmed, null, 2);
  } catch {
    return raw;
  }
}

/**
 * Read a file relative to projectRoot, normalizing line endings and
 * stripping trailing whitespace per line to keep cache hashes stable
 * across editors. Returns null if the file does not exist or is empty.
 *
 * @param {string} projectRoot
 * @param {string} relPath
 * @returns {Promise<string | null>}
 */
async function readScaffoldFile(projectRoot, relPath) {
  const abs = path.join(projectRoot, relPath);
  try {
    const raw = await fsp.readFile(abs, 'utf-8');
    if (!raw) return null;
    let text = raw.replace(/\r\n/g, '\n');
    if (path.basename(relPath) === 'package.json') {
      text = trimPackageJson(text);
    }
    return text;
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      log.debug('readScaffoldFile failed', { relPath, error: err.message });
    }
    return null;
  }
}

/** Files below this size are cheaper whole than summarised. */
const DIGEST_MIN_BYTES = 400;
const DIGEST_MAX_ITEMS = 60;

function firstDocSentence(lines, exportIndex) {
  // Walk up over the JSDoc block that ends right above the export.
  let i = exportIndex - 1;
  while (i >= 0 && lines[i].trim() === '') i -= 1;
  if (i < 0 || !lines[i].trim().endsWith('*/')) return '';
  const end = i;
  while (i >= 0 && !lines[i].includes('/**')) i -= 1;
  if (i < 0) return '';
  const text = lines.slice(i, end + 1).join('\n')
    .replace(/\/\*\*|\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\*\s?/, '').trim())
    .filter((l) => l && !l.startsWith('@'))
    .join(' ');
  const sentence = text.split(/(?<=[.!?])\s/)[0] || '';
  return sentence.length > 120 ? `${sentence.slice(0, 117)}…` : sentence;
}

function signatureOf(line) {
  // Everything up to the body / arrow / assignment value, params kept.
  const m = line.match(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)\s*(\([^)]*\))?/);
  if (!m) return null;
  const name = m[1];
  const parens = m[2] || (line.includes('=>') ? (line.match(/=\s*(?:async\s*)?(\([^)]*\))\s*=>/) || [])[1] : null);
  const kind = /^export\s+(?:default\s+)?class\b/.test(line) ? 'class ' : '';
  const dflt = /^export\s+default\b/.test(line) ? 'default ' : '';
  return `${dflt}${kind}${name}${parens ?? ''}`;
}

function digestScript(lines) {
  const items = [];
  lines.forEach((line, idx) => {
    if (!line.startsWith('export')) return;
    const list = line.match(/^export\s*\{([^}]*)\}/);
    if (list) {
      for (const part of list[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop();
        if (name) items.push(name);
      }
      return;
    }
    const sig = signatureOf(line);
    if (!sig) return;
    const doc = firstDocSentence(lines, idx);
    items.push(doc ? `${sig} — ${doc}` : sig);
  });
  return items.length ? ['exports:', ...items.slice(0, DIGEST_MAX_ITEMS).map((i) => `- ${i}`)] : ['(no exports)'];
}

function uniq(values, limit = DIGEST_MAX_ITEMS) {
  const seen = [];
  for (const v of values) if (!seen.includes(v)) seen.push(v);
  const shown = seen.slice(0, limit).join(', ');
  return seen.length > limit ? `${shown} (+${seen.length - limit} more)` : shown;
}

function digestStyles(text) {
  const tokens = [...text.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]);
  const classes = [...text.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_-]*)/g)].map((m) => `.${m[1]}`);
  const out = [];
  if (tokens.length) out.push(`tokens: ${uniq(tokens)}`);
  if (classes.length) out.push(`classes: ${uniq(classes)}`);
  return out.length ? out : ['(no tokens or classes)'];
}

function digestHtml(text) {
  const ids = [...text.matchAll(/\sid="([^"]+)"/g)].map((m) => `#${m[1]}`);
  const scripts = [...text.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
  const styles = [...text.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const out = [];
  if (ids.length) out.push(`ids: ${uniq(ids)}`);
  if (scripts.length) out.push(`scripts: ${uniq(scripts)}`);
  if (styles.length) out.push(`stylesheets: ${uniq(styles)}`);
  return out.length ? out : ['(no ids, scripts or stylesheets)'];
}

/**
 * Summarise one file for the prompt, or return null when it should be
 * inlined whole (package.json, anything tiny, or a type we cannot digest).
 *
 * @param {string} relPath
 * @param {string} contents
 * @returns {string | null}
 */
export function digestFile(relPath, contents) {
  if (path.basename(relPath) === 'package.json') return null;
  if (Buffer.byteLength(contents, 'utf-8') < DIGEST_MIN_BYTES) return null;
  const ext = path.extname(relPath).toLowerCase();
  const lines = contents.replace(/\n+$/, '').split('\n');
  let body;
  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext)) body = digestScript(lines);
  else if (ext === '.css') body = digestStyles(contents);
  else if (ext === '.html') body = digestHtml(contents);
  else if (ext === '.json') {
    try { body = [`keys: ${uniq(Object.keys(JSON.parse(contents)))}`]; } catch { return null; }
  } else return null;
  return `<digest path="${relPath}" lines="${lines.length}">\n${body.join('\n')}\n</digest>`;
}

/** Inline whole when the pack says so, otherwise digest (falling back to whole). */
function renderBlock(config, relPath, contents) {
  const inline = config.inline ?? config.required ?? config.files;
  if (inline.includes(relPath)) return formatFileBlock(relPath, contents);
  return digestFile(relPath, contents) ?? formatFileBlock(relPath, contents);
}

/**
 * Format one file as a `<file path="...">` block. The wrapper element is
 * chosen for unambiguous boundaries (markdown fences risk colliding with
 * code that contains fences itself, especially MDX or markdown files).
 *
 * @param {string} relPath
 * @param {string} contents
 * @returns {string}
 */
function formatFileBlock(relPath, contents) {
  return `<file path="${relPath}">\n${contents.replace(/\n+$/, '')}\n</file>`;
}

/**
 * Recursively walk a directory and return a flat list of `relPath, bytes`
 * entries. Skips `node_modules`, build artifact directories, hidden dotted
 * folders, and lockfiles — all noise for an LLM trying to understand the
 * shape of the codebase.
 *
 * @param {string} projectRoot
 * @param {string} relRoot - directory to walk, relative to projectRoot
 * @returns {Promise<Array<{ relPath: string, bytes: number }>>}
 */
async function walkDirForTree(projectRoot, relRoot) {
  const entries = [];
  const abs = path.join(projectRoot, relRoot);
  let dirents;
  try {
    dirents = await fsp.readdir(abs, { withFileTypes: true });
  } catch {
    return entries;
  }
  for (const ent of dirents) {
    const name = ent.name;
    if (name.startsWith('.')) continue;
    if (name === 'node_modules' || name === 'dist' || name === 'build' || name === '.next') continue;
    const childRel = path.posix.join(relRoot, name);
    if (ent.isDirectory()) {
      const nested = await walkDirForTree(projectRoot, childRel);
      entries.push(...nested);
    } else if (ent.isFile()) {
      try {
        const stat = await fsp.stat(path.join(projectRoot, childRel));
        entries.push({ relPath: childRel, bytes: stat.size });
      } catch {
        /* ignore */
      }
    }
  }
  return entries;
}

/**
 * Format a directory tree as a list of "relPath  N B" lines, sorted
 * alphabetically. Used for scaffolds that declare `treeDirs`, where the
 * full set of files is too large to inline but the agent still benefits
 * from knowing what primitives exist before deciding what to read.
 *
 * @param {string} projectRoot
 * @param {string} relRoot
 * @returns {Promise<string | null>}
 */
async function formatDirTree(projectRoot, relRoot) {
  const entries = await walkDirForTree(projectRoot, relRoot);
  if (entries.length === 0) return null;
  entries.sort((a, b) => a.relPath.localeCompare(b.relPath));
  const lines = entries.map((e) => `${e.relPath}  ${e.bytes} B`);
  return `### ${relRoot}/\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
}

/**
 * Build the inlined scaffold source-pack block for a project.
 *
 * @param {string} projectRoot - absolute path to the cloned project
 * @param {string} scaffoldId - manifest scaffoldId (e.g. 'scaffold-next')
 * @returns {Promise<string | null>} the formatted block, or null if the
 *   scaffold is unknown / projectRoot is missing
 */
/**
 * Report a pack's budget without building the prompt text — so CI can assert
 * the budget is sane instead of hoping someone reads a log line.
 *
 * @param {string} projectRoot
 * @param {string} scaffoldId
 * @returns {Promise<{cap: number, requiredBytes: number, optionalDropped: number, withinBudget: boolean} | null>}
 */
export async function inspectScaffoldSourcePack(projectRoot, scaffoldId) {
  const config = digestConfig(scaffoldId);
  if (!config) return null;
  const cap = config.byteCap || DEFAULT_BYTE_CAP;
  const required = new Set(config.required || config.files);

  let requiredBytes = 0;
  for (const rel of config.files.filter((f) => required.has(f))) {
    const contents = await readScaffoldFile(projectRoot, rel);
    if (contents === null) continue;
    requiredBytes += Buffer.byteLength(renderBlock(config, rel, contents), 'utf-8');
  }

  let used = requiredBytes;
  let optionalDropped = 0;
  const optional = config.files.filter((f) => !required.has(f));
  for (let i = 0; i < optional.length; i++) {
    const contents = await readScaffoldFile(projectRoot, optional[i]);
    if (contents === null) continue;
    const bytes = Buffer.byteLength(renderBlock(config, optional[i], contents), 'utf-8');
    if (used + bytes > cap) { optionalDropped = optional.length - i; break; }
    used += bytes;
  }
  return { cap, requiredBytes, optionalDropped, withinBudget: requiredBytes <= cap };
}

export async function buildScaffoldSourcePack(projectRoot, scaffoldId) {
  if (!projectRoot || !scaffoldId) return null;
  const config = digestConfig(scaffoldId);
  if (!config) return null;

  const cap = config.byteCap || DEFAULT_BYTE_CAP;
  const sections = [];
  let totalBytes = 0;
  let dropped = 0;

  const header = [
    `## Scaffold Digest: ${scaffoldId}`,
    ``,
    `What this project's scaffold files contain, read from disk just now. ` +
      `A \`<file>\` block is the full current contents — edit it without re-reading. ` +
      `A \`<digest>\` block lists a file's exports (with signature and one-line doc), ` +
      `tokens, class names or ids so you know what to import and reference; ` +
      `\`read_file\` a digested file before you edit it.`,
    ``,
  ].join('\n');
  sections.push(header);

  // REQUIRED files are inlined whatever the budget says. The reference game is
  // the few-shot example the whole pack exists to deliver, so dropping it to
  // stay under a byte cap inverts the point of the optimisation — and that is
  // exactly what used to happen: the old loop `continue`d past an oversized
  // file, so a large src/main.js was skipped while smaller, less important
  // files after it still got inlined. The model received stable infrastructure
  // it must not edit and not the example it was meant to imitate.
  const required = new Set(config.required || config.files);
  const requiredPaths = config.files.filter((f) => required.has(f));
  const optionalPaths = config.files.filter((f) => !required.has(f));

  // The cap budgets the AS-SHIPPED scaffold, and CI asserts every scaffold's
  // required files fit it. The pack is read from the live project, though,
  // so on a follow-up build the "reference game" is the user's own game —
  // prod saw scaffold-game at 27.8 KB against a 22 KB cap. That code is what
  // the model must read to edit anyway, so inlining it saves a round trip
  // rather than costing tokens, up to a hard ceiling. Past the ceiling a
  // required file becomes a pointer instead of silently growing every turn.
  const ceiling = Math.max(cap, REQUIRED_CEILING_BYTES);
  const omittedRequired = [];
  for (const relPath of requiredPaths) {
    const contents = await readScaffoldFile(projectRoot, relPath);
    if (contents === null) continue;
    const block = renderBlock(config, relPath, contents);
    const blockBytes = Buffer.byteLength(block, 'utf-8');
    if (totalBytes + blockBytes > ceiling) {
      omittedRequired.push({ relPath, bytes: Buffer.byteLength(contents, 'utf-8') });
      continue;
    }
    sections.push(block);
    totalBytes += blockBytes;
  }

  if (omittedRequired.length > 0) {
    const lines = omittedRequired.map(({ relPath, bytes }) => `- ${relPath} (${(bytes / 1024).toFixed(1)} KB)`);
    const pointer = [
      '### Not inlined — this project outgrew the inline budget',
      'Call `read_file` on these before editing them; they hold the current project code:',
      ...lines,
    ].join('\n');
    sections.push(pointer);
    totalBytes += Buffer.byteLength(pointer, 'utf-8');
  }

  if (totalBytes > cap) {
    log.info('scaffold source pack: project outgrew the scaffold budget', {
      scaffoldId, cap, ceiling, requiredBytes: totalBytes,
      omittedRequired: omittedRequired.map((f) => f.relPath),
    });
  }

  // Optional files fill what's left, in priority order. `break`, not
  // `continue`: the list is ordered by importance, so once something does not
  // fit, nothing after it should jump the queue.
  for (const relPath of optionalPaths) {
    const contents = await readScaffoldFile(projectRoot, relPath);
    if (contents === null) continue;
    const block = renderBlock(config, relPath, contents);
    const blockBytes = Buffer.byteLength(block, 'utf-8');
    if (totalBytes + blockBytes > cap) {
      dropped += optionalPaths.length - optionalPaths.indexOf(relPath);
      break;
    }
    sections.push(block);
    totalBytes += blockBytes;
  }

  if (Array.isArray(config.treeDirs) && config.treeDirs.length > 0) {
    const treeSections = [];
    for (const dir of config.treeDirs) {
      const tree = await formatDirTree(projectRoot, dir);
      if (tree) treeSections.push(tree);
    }
    if (treeSections.length > 0) {
      const treeHeader =
        `### File trees (use \`read_file\` to fetch any of these on demand)`;
      const treeBlock = [treeHeader, ...treeSections].join('\n\n');
      const treeBytes = Buffer.byteLength(treeBlock, 'utf-8');
      if (totalBytes + treeBytes <= cap) {
        sections.push(treeBlock);
        totalBytes += treeBytes;
      } else {
        dropped += 1;
      }
    }
  }

  if (dropped > 0) {
    log.warn('scaffold source pack hit byte cap', {
      scaffoldId,
      cap,
      totalBytes,
      droppedSections: dropped,
    });
  }

  // If only the header made it through, there is nothing useful to inline.
  if (sections.length <= 1) return null;
  return sections.join('\n\n');
}

/**
 * Test-only: the scaffold ids whose manifest declares files to digest, so
 * test suites can iterate deterministically.
 */
export function listConfiguredScaffolds() {
  return allScaffolds().filter((e) => digestConfig(e.id)).map((e) => e.id);
}
