// @ts-check
/**
 * Template and instructional copy that must never reach a user: the phrases
 * upstream starters and half-finished builds leave on screen. One list, read
 * by the `starter-file-still-present` rule (source, comments stripped) and by
 * the eval harness's browser stage (rendered text), so the two agree on what
 * "template copy" means.
 *
 * Deliberately not here: the neutral demo copy the scaffolds ship on purpose
 * ("Overview", "Starter", the checklist items). The fingerprint of the
 * starter files catches an unreplaced demo; this list catches placeholder
 * text in anything the model wrote.
 */

/** Case-insensitive substrings; each is a complete phrase, never a lone word. */
export const STARTER_COPY_PHRASES = Object.freeze([
  'Edit src/',
  'Replace this with',
  'Hello, world',
  'Hello world',
  'Lorem ipsum',
  'Coming soon',
  'Under construction',
  'Customize this scaffold',
  'Get started by editing',
  'Welcome to Next.js',
  'Vite + React',
  'Click on the Vite',
  'Kubernetes-compatible',
  'Your app goes here',
  'Placeholder content',
  'Insert text here',
]);

/**
 * The first denylisted phrase in `text`, or null.
 * @param {string} text
 * @returns {string | null}
 */
export function findStarterCopy(text) {
  const haystack = String(text || '').toLowerCase();
  for (const phrase of STARTER_COPY_PHRASES) {
    if (haystack.includes(phrase.toLowerCase())) return phrase;
  }
  return null;
}
