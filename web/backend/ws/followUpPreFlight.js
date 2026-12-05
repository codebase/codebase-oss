/**
 * Which project files a follow-up build's prompt inlines.
 *
 * The pre-flight used to inline every file in directory order until a 60 KB
 * budget ran out. On the vanilla scaffold that is LICENSE, README, DESIGN.md,
 * CONTEXT.md and the preview inspector before most of the app, so a
 * 28-file project sent ~60 KB of mostly boilerplate and still left the
 * files the request touched to `read_file` turns.
 *
 * The prompt now inlines, in order: the entry files, the files the request
 * names (by path or by content), and — while the block stays small — the
 * remaining source files; everything else is listed by name for the model
 * to read on demand. Boilerplate the system prompt already covers (RULES.md,
 * DESIGN.md) and scaffold internals never ride along.
 */

/** Total bytes of inlined source the prompt may carry. */
export const FOLLOW_UP_PREFLIGHT_MAX_BYTES = 60_000;
/** Source files the request does not name ride along only up to this total. */
export const FOLLOW_UP_PREFLIGHT_FILL_BYTES = 24_000;
/** A truncated file is inlined only when at least this much of it fits. */
const MIN_TRUNCATED_BYTES = 200;

const BOILERPLATE_RE = /^(?:LICENSE(?:\.\w+)?|README(?:\.\w+)?|CONTEXT\.md|DESIGN\.md|RULES\.md|AGENTS\.md|CHANGELOG\.md|CONVERSATION\.md|plan\.md|package(?:-lock)?\.json|tsconfig(?:\.\w+)?\.json|jsconfig\.json|pnpm-lock\.yaml|yarn\.lock|\.codebase\/.*)$/i;
const BINARY_RE = /\.(?:png|jpe?g|gif|webp|avif|ico|svg|woff2?|ttf|otf|eot|mp[34]|wav|ogg|webm|pdf|zip|glb|gltf)$/i;
const SCAFFOLD_INTERNAL_RE = /^assets\/preview-inspector\.js$/;
const ENTRY_RE = new RegExp([
  '^index\\.html$',
  '^src\\/main\\.[jt]sx?$',
  '^src\\/[Aa]pp\\.[jt]sx?$',
  '^(?:src\\/)?app\\/(?:page|layout)\\.[jt]sx?$',
  '^pages\\/(?:index|_app)\\.[jt]sx?$',
  '^(?:server|index)\\.[jt]s$',
].join('|'));

const STOP_WORDS = new Set([
  'the', 'and', 'add', 'make', 'with', 'for', 'that', 'this', 'into', 'from', 'when', 'then',
  'all', 'use', 'can', 'should', 'please', 'want', 'need', 'like', 'also', 'but', 'not', 'are',
  'was', 'were', 'has', 'have', 'its', 'our', 'your', 'you', 'they', 'them', 'their', 'there',
  'where', 'which', 'what', 'who', 'how', 'why', 'will', 'would', 'could', 'just', 'some',
  'any', 'each', 'every', 'more', 'less', 'new', 'change', 'update', 'fix', 'show', 'put',
  'app', 'page', 'site', 'user', 'users', 'thing', 'things', 'one', 'two', 'get', 'set',
]);

/**
 * The request's content words, each with a crude singular so "habits"
 * matches habit.js and "toggles" matches toggle.
 * @param {string} prompt
 * @returns {string[]}
 */
export function requestKeywords(prompt) {
  const words = String(prompt || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
  const keywords = new Set();
  for (const word of words) {
    keywords.add(word);
    if (word.endsWith('ies') && word.length > 4) keywords.add(`${word.slice(0, -3)}y`);
    else if (word.endsWith('es') && word.length > 4) keywords.add(word.slice(0, -2));
    if (word.endsWith('s') && word.length > 3) keywords.add(word.slice(0, -1));
  }
  return [...keywords];
}

function isExcluded(filePath) {
  return BOILERPLATE_RE.test(filePath) || BINARY_RE.test(filePath) || SCAFFOLD_INTERNAL_RE.test(filePath);
}

function pathWords(filePath) {
  return String(filePath).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * How strongly a file is about the request: path matches weigh three, each
 * distinct keyword found in the content weighs one.
 */
function relevanceScore(filePath, content, keywords) {
  if (keywords.length === 0) return 0;
  const words = pathWords(filePath);
  const text = String(content || '').toLowerCase();
  let score = 0;
  for (const keyword of keywords) {
    if (words.some((word) => word === keyword || (keyword.length >= 4 && word.includes(keyword)))) score += 3;
    if (text.includes(keyword)) score += 1;
  }
  return score;
}

/** Source files first by directory depth order the model expects: src/, then styles/, then the rest. */
function fillOrder(a, b) {
  const rank = (p) => (p.startsWith('src/') ? 0 : p.startsWith('styles/') ? 1 : 2);
  return rank(a.path) - rank(b.path) || a.path.localeCompare(b.path);
}

/**
 * @param {{ files: Array<{ path: string, content: string }>, prompt: string, maxBytes?: number, fillBytes?: number }} input
 *   `files` is every readable project file (the walk's order does not matter).
 * @returns {{
 *   shown: Array<{ path: string, content: string, truncated: boolean, why: 'entry' | 'request' | 'source' }>,
 *   omitted: string[],
 *   complete: boolean,
 *   totalSourceFiles: number,
 * }}
 */
export function selectFollowUpPreFlightFiles({
  files,
  prompt,
  maxBytes = FOLLOW_UP_PREFLIGHT_MAX_BYTES,
  fillBytes = FOLLOW_UP_PREFLIGHT_FILL_BYTES,
}) {
  const source = (Array.isArray(files) ? files : [])
    .filter((file) => file && typeof file.path === 'string' && typeof file.content === 'string')
    .filter((file) => !isExcluded(file.path));
  const keywords = requestKeywords(prompt);

  const entries = source.filter((file) => ENTRY_RE.test(file.path)).sort((a, b) => a.path.localeCompare(b.path));
  const entryPaths = new Set(entries.map((file) => file.path));
  const matched = source
    .filter((file) => !entryPaths.has(file.path))
    .map((file) => ({ file, score: relevanceScore(file.path, file.content, keywords) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path))
    .map((entry) => entry.file);
  const chosen = new Set([...entryPaths, ...matched.map((file) => file.path)]);
  const rest = source.filter((file) => !chosen.has(file.path)).sort(fillOrder);

  const shown = [];
  let total = 0;
  let budgetExhausted = false;
  const take = (file, why, limit) => {
    if (budgetExhausted) return false;
    if (total + file.content.length <= limit) {
      shown.push({ path: file.path, content: file.content, truncated: false, why });
      total += file.content.length;
      return true;
    }
    const remaining = limit - total;
    if (remaining >= MIN_TRUNCATED_BYTES) {
      shown.push({ path: file.path, content: file.content.slice(0, remaining), truncated: true, why });
      total += remaining;
    }
    budgetExhausted = true;
    return false;
  };
  for (const file of entries) take(file, 'entry', maxBytes);
  for (const file of matched) take(file, 'request', maxBytes);
  // Unmatched source only while the whole block stays small: a few-file app
  // arrives complete, a large one leaves the unrelated files to read_file.
  for (const file of rest) {
    if (budgetExhausted || total + file.content.length > Math.min(fillBytes, maxBytes)) break;
    take(file, 'source', maxBytes);
  }

  const shownPaths = new Set(shown.filter((file) => !file.truncated).map((file) => file.path));
  const omitted = source.map((file) => file.path).filter((p) => !shownPaths.has(p)).sort();
  return {
    shown,
    omitted,
    complete: omitted.length === 0,
    totalSourceFiles: source.length,
  };
}

/**
 * The prompt block. Its header keeps the markers ws/formatters.js keys its
 * edit instruction on: "complete source" when every source file is shown,
 * "PARTIAL" otherwise.
 * @param {ReturnType<typeof selectFollowUpPreFlightFiles>} selection
 */
export function formatFollowUpPreFlightBlock(selection) {
  if (!selection || selection.shown.length === 0) return '';
  const sections = selection.shown.map(({ path, content, truncated }) => (
    truncated
      ? `### ${path}\n\`\`\`\n${content}\n... (truncated — use \`read_file\` to see full contents)\n\`\`\``
      : `### ${path}\n\`\`\`\n${content}\n\`\`\``
  ));
  const header = selection.complete
    ? '## Current project files (complete source)'
    : `## Current project files (PARTIAL — ${selection.shown.length} of ${selection.totalSourceFiles} source files shown, chosen for this request)`;
  const omittedNote = selection.omitted.length > 0
    ? `\n**Files not shown (use \`read_file\` before editing):** ${selection.omitted.join(', ')}\n`
    : '';
  return `\n${header}\n${omittedNote}${sections.join('\n\n')}\n`;
}
