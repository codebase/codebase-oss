/**
 * Maps a markdown fence tag onto the grammar name `prism-async-light` can
 * actually load.
 *
 * The async loader map is keyed by canonical refractor names and ships no
 * alias table, and a failed load is swallowed rather than thrown. So an
 * unmapped tag degrades *silently* to unhighlighted text — there is no error
 * to notice. `ts` alone is most of the fenced code in the skill catalog, which
 * is why this table exists instead of passing the tag straight through.
 */
const LANGUAGE_ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  md: 'markdown',
  mdx: 'markdown',
  yml: 'yaml',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  golang: 'go',
  // Not real grammars, but a .env file is KEY=value with `#` comments, which
  // is exactly what the shell grammar already highlights.
  env: 'bash',
  dotenv: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  dockerfile: 'docker',
};

/** Returns the grammar to highlight with, or null to render as plain text. */
export function resolveLanguage(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const lower = tag.toLowerCase();
  if (lower === 'text' || lower === 'plaintext' || lower === 'plain') return null;
  return LANGUAGE_ALIASES[lower] ?? lower;
}
