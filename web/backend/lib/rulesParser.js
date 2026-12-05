/**
 * rulesParser — extract the list of scaffold files whose presence the
 * validator enforces from RULES.md.
 *
 * RULES.md is a per-project markdown file seeded by ws/agentsmd.js at
 * project creation and read by agent/systemPrompt.js on every build as
 * "Project Rules (User-Defined)". Scaffolds ship with RULES.md
 * pre-populated with a `## Scaffold Invariants` section listing the
 * structural files whose existence the validator checks.
 *
 * The validator-as-gate reads this list on every build. See
 * .settings/features/feature-workspace-validatorAsAGate.md for the full contract.
 *
 * Heading back-compat: older per-project RULES.md files used the name
 * `## Protected Files`. Both headings are recognised.
 */

/**
 * Parse the scaffold-invariants section of a RULES.md markdown string
 * into an array of path strings.
 *
 * Rules:
 *   - Matches heading `## Scaffold Invariants` or (legacy) `## Protected Files`.
 *   - Captures content until the next `##` heading OR end of file.
 *   - Extracts lines that start with `- ` or `* ` (Markdown bullet markers).
 *   - Strips trailing HTML comments (`<!-- ... -->`) from each bullet line.
 *   - Ignores prose bullets; protected entries must be a single path token.
 *   - Trims surrounding whitespace from each extracted path.
 *   - Ignores prose lines (any line not starting with a bullet marker).
 *   - Returns `null` when the section is absent, empty, or has no bullets.
 *
 * @param {string} rulesMdContent - Full contents of a RULES.md file.
 * @returns {string[] | null} Array of scaffold-invariant file paths, or null.
 */
export function parseProtectedFiles(rulesMdContent) {
  if (typeof rulesMdContent !== 'string' || rulesMdContent.length === 0) {
    return null;
  }

  // Find the invariants heading and capture everything until the next ##
  // heading or end of file. The `m` flag makes `^` and `$` match line
  // boundaries so we don't match a heading-looking string mid-line.
  const section = rulesMdContent.match(
    /^##\s+(?:Scaffold Invariants|Protected Files)\s*$([\s\S]*?)(?=^##\s|$(?![\r\n]))/m,
  );
  if (!section) return null;

  // Each bullet-list line starts with `- ` or `* `. Everything else
  // (prose, blank lines, HTML comments) is ignored. We also strip
  // trailing HTML comments, surrounding whitespace, and markdown code
  // backticks (`path`) — RULES.md authors commonly wrap paths in them
  // for readability, and carrying the backticks into fs.access breaks
  // the existence check.
  const paths = section[1]
    .split('\n')
    .map((line) => {
      const match = line.match(/^\s*[-*]\s+(.+?)(?:\s*<!--.*?-->)?\s*$/);
      if (!match) return null;
      const candidate = match[1].trim().replace(/^`+|`+$/g, '');
      return /\s/.test(candidate) ? null : candidate;
    })
    .filter((p) => p !== null && p.length > 0);

  return paths.length > 0 ? paths : null;
}
