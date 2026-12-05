/**
 * Friendly status lines for build tool activity.
 *
 * The build agent emits raw tool events (`write_file`, `backend_create_table`,
 * …). Rendering those verbatim reads like a machine ("write_file completed").
 * This maps each tool to a human, present/past-tense line with its target —
 * the same split Claude Code uses (renderToolUseMessage / renderToolResultMessage):
 * an *active* line while it runs ("Writing App.tsx") and a *done* line after
 * ("Wrote App.tsx"). Unknown tools fall back to a humanized name so nothing
 * ever renders a raw snake_case identifier.
 */

type ToolArgs = Record<string, unknown> | undefined | null;

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Last path segment, e.g. "src/components/Header.tsx" → "Header.tsx". */
function basename(p: string): string {
  const clean = p.replace(/\/+$/, '');
  const seg = clean.slice(clean.lastIndexOf('/') + 1);
  return seg || clean || p;
}

/** First line of a shell command, trimmed to a glanceable length. */
function shortCommand(cmd: string): string {
  const firstLine = (cmd.split('\n')[0] ?? '').trim();
  return firstLine.length > 48 ? `${firstLine.slice(0, 47)}…` : firstLine;
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

/** snake_case / kebab tool name → "Title Case" fallback. */
function humanize(name: string): string {
  return name
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

type Phrase = { active: string; done: string };

/**
 * Per-tool phrasing. `a`/`d` build the active and done lines from the args.
 * Keep these warm and concrete — name the thing being touched.
 */
const TOOLS: Record<string, (args: ToolArgs) => Phrase> = {
  write_file: (a) => file('Writing', 'Wrote', a),
  edit_file: (a) => file('Editing', 'Edited', a),
  multi_edit: (a) => file('Editing', 'Edited', a),
  read_file: (a) => file('Reading', 'Read', a),
  list_files: () => ({ active: 'Looking through the files', done: 'Listed the files' }),
  search_files: (a) => {
    const q = str(a?.query) || str(a?.pattern);
    return { active: q ? `Searching for “${q}”` : 'Searching the code', done: q ? `Searched for “${q}”` : 'Searched the code' };
  },
  execute: (a) => cmd(a),
  shell: (a) => cmd(a),
  web_search: (a) => {
    const q = str(a?.query);
    return { active: q ? `Searching the web for “${q}”` : 'Searching the web', done: 'Searched the web' };
  },
  web_read: (a) => {
    const h = str(a?.url) ? hostOf(str(a?.url)) : '';
    return { active: h ? `Reading ${h}` : 'Reading a page', done: h ? `Read ${h}` : 'Read a page' };
  },
  generate_image: () => ({ active: 'Generating an image', done: 'Generated an image' }),
  backend_provision: () => ({ active: 'Setting up your backend', done: 'Backend ready' }),
  backend_create_table: (a) => {
    const n = str(a?.name) || str(a?.table);
    return { active: n ? `Creating the ${n} table` : 'Creating a table', done: n ? `Created the ${n} table` : 'Created a table' };
  },
  backend_seed: (a) => {
    const n = str(a?.table) || str(a?.name);
    return { active: n ? `Adding starter data to ${n}` : 'Adding starter data', done: n ? `Seeded ${n}` : 'Added starter data' };
  },
  backend_query: (a) => {
    const n = str(a?.table) || str(a?.name);
    return { active: n ? `Checking the ${n} table` : 'Querying the backend', done: n ? `Checked ${n}` : 'Queried the backend' };
  },
  propose_plan: () => ({ active: 'Sketching a plan', done: 'Drafted a plan' }),
  save_memory: () => ({ active: 'Making a note', done: 'Noted' }),
  task_create: () => ({ active: 'Updating the to-do list', done: 'Updated the to-do list' }),
  task_update: () => ({ active: 'Updating the to-do list', done: 'Updated the to-do list' }),
  task_list: () => ({ active: 'Reviewing the to-do list', done: 'Reviewed the to-do list' }),
  ask_user: () => ({ active: 'Asking you a question', done: 'Asked a question' }),
};

function file(active: string, done: string, a: ToolArgs): Phrase {
  const name = str(a?.path) ? basename(str(a?.path)) : '';
  return { active: name ? `${active} ${name}` : `${active} a file`, done: name ? `${done} ${name}` : `${done} a file` };
}

function cmd(a: ToolArgs): Phrase {
  const c = str(a?.command) || str(a?.cmd);
  return { active: c ? `Running ${shortCommand(c)}` : 'Running a command', done: c ? `Ran ${shortCommand(c)}` : 'Ran a command' };
}

function phraseFor(toolName: string, args: ToolArgs): Phrase {
  const fn = TOOLS[toolName];
  if (fn) return fn(args);
  const h = humanize(toolName);
  return { active: h, done: `${h} — done` };
}

/** Friendly line shown while a tool is running. */
export function toolStatusActive(toolName: string, args?: ToolArgs): string {
  return phraseFor(toolName, args).active;
}

/** Friendly line shown after a tool finishes. */
export function toolStatusDone(toolName: string, args?: ToolArgs): string {
  return phraseFor(toolName, args).done;
}

/**
 * Whimsical present-participle verbs for the "thinking between steps" state —
 * our take on Claude Code's spinner verbs. Sampled at random; keep the list
 * warm and on-brand (a little playful, never cutesy-to-the-point-of-noise).
 */
export const THINKING_VERBS = [
  'Thinking', 'Planning', 'Composing', 'Wiring things up', 'Designing',
  'Shaping', 'Assembling', 'Sketching', 'Considering', 'Crafting',
  'Polishing', 'Connecting the dots', 'Working it out', 'Building',
  'Arranging', 'Refining', 'Piecing it together', 'Mapping it out',
];

/** A stable-ish verb for a given tick index (avoids per-render flicker). */
export function thinkingVerb(tick: number): string {
  return THINKING_VERBS[Math.abs(tick) % THINKING_VERBS.length] ?? 'Working';
}

export type ToolCategory =
  | 'file' | 'read' | 'search' | 'command' | 'backend' | 'media' | 'web' | 'plan' | 'task' | 'other';

const CATEGORY: Record<string, ToolCategory> = {
  write_file: 'file', edit_file: 'file', multi_edit: 'file',
  read_file: 'read', list_files: 'read',
  search_files: 'search', web_search: 'search',
  execute: 'command', shell: 'command',
  backend_provision: 'backend', backend_create_table: 'backend', backend_seed: 'backend', backend_query: 'backend',
  generate_image: 'media',
  web_read: 'web',
  propose_plan: 'plan', save_memory: 'plan',
  task_create: 'task', task_update: 'task', task_list: 'task',
};

/** Subtle glyph per category — readable in both the orb view and the logs. */
const CATEGORY_EMOJI: Record<ToolCategory, string> = {
  file: '✏️', read: '👀', search: '🔍', command: '⚡', backend: '🗄️',
  media: '🖼️', web: '🌐', plan: '🧭', task: '✓', other: '•',
};

export function toolCategory(toolName: string): ToolCategory {
  return CATEGORY[toolName] ?? 'other';
}

/** Emoji glyph for a tool, for the status line / log row. */
export function toolGlyph(toolName: string): string {
  return CATEGORY_EMOJI[toolCategory(toolName)];
}

const COMPLETION_VERBS = ['Built', 'Shipped', 'Assembled', 'Crafted', 'Wired up', 'Put together'];

/** Friendly turn-completion line, e.g. "Built your app in 2m 14s". */
export function buildCompletionLine(durationMs: number, seed = 0): string {
  const verb = COMPLETION_VERBS[Math.abs(seed) % COMPLETION_VERBS.length] ?? 'Built';
  const s = Math.max(0, Math.floor(durationMs / 1000));
  // A restored completed session can briefly hydrate with a fresh local start
  // timestamp. Omit the duration instead of celebrating an impossible 0s build.
  if (s < 1) return `${verb} your app`;
  const dur = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${verb} your app in ${dur}`;
}
