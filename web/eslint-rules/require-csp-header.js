// @ts-check
/**
 * @fileoverview Require a Content-Security-Policy header in framework
 * config files that are responsible for declaring HTTP headers for
 * generated projects.
 *
 * Scope: fires only on files whose name matches a known header surface:
 *   - next.config.{js,mjs,cjs,ts}
 *   - middleware.{js,ts}
 *   - vercel.json / netlify.toml are not linted here (not JS sources).
 *
 * Heuristic: if the file does not reference the literal string
 * 'Content-Security-Policy' anywhere in its source, emit a Program-level
 * warning pointing at the first statement. This is deliberately a
 * source-text check rather than an AST walk — teams structure header
 * declarations wildly differently (arrays, helpers, imports from a
 * shared module), and a string check catches the common case without
 * false positives on helpers that correctly delegate.
 *
 * Severity: `warn` in the recommended preset so it does not break
 * pre-existing projects, but is surfaced by the --ci mode's warning
 * budget.
 */

const TARGETS = [
  /(^|\/)next\.config\.(js|mjs|cjs|ts)$/,
  /(^|\/)middleware\.(js|ts)$/,
];

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Require a Content-Security-Policy header declaration in framework config files.',
      recommended: true,
    },
    messages: {
      missing:
        'No Content-Security-Policy header found in {{file}}. Add one to the headers() export to mitigate XSS and clickjacking.',
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename || context.getFilename?.() || '';
    if (!TARGETS.some((re) => re.test(filename))) return {};
    const source = context.sourceCode?.getText?.() ?? context.getSourceCode().getText();
    if (source.includes('Content-Security-Policy')) return {};
    return {
      Program(node) {
        const target = node.body[0] ?? node;
        context.report({
          node: target,
          messageId: 'missing',
          data: { file: filename.split('/').pop() || filename },
        });
      },
    };
  },
};

export default rule;
