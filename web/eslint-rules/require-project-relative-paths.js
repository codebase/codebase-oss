// @ts-check
/**
 * @fileoverview Forbid absolute filesystem paths in generated project source.
 *
 * Generated code that hard-codes `/Users/...`, `/home/...`, `C:\\Users\\...`,
 * etc. is non-portable and leaks information about the build environment.
 * Generated files must use project-relative paths or values resolved from
 * `process.cwd()` / `import.meta.url` / `path.join(__dirname, ...)`.
 *
 * Allowlist:
 *   - `/dev/null`, `/tmp` style virtual paths used in unit tests.
 *   - URL paths starting with `/api/`, `/static/` etc. (no drive letter,
 *     no `~`, no second segment that looks like a username).
 *
 * The rule only inspects string literals and template literals so it
 * never trips on documentation prose.
 */

const POSIX_USER_RE = /^\/(Users|home|root|var\/folders)\//;
const WINDOWS_RE = /^[a-zA-Z]:[\\/](Users|Documents and Settings|Windows)/i;
const TILDE_HOME_RE = /^~\//;

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow absolute filesystem paths in generated project source.',
      recommended: true,
    },
    messages: {
      absolute:
        'Absolute path "{{value}}" is non-portable. Use a project-relative path or path.join(__dirname, ...).',
    },
    schema: [],
  },
  create(context) {
    function check(node, value) {
      if (typeof value !== 'string') return;
      if (value.length > 512) return; // skip giant blobs
      if (
        POSIX_USER_RE.test(value) ||
        WINDOWS_RE.test(value) ||
        TILDE_HOME_RE.test(value)
      ) {
        const display = value.length > 80 ? value.slice(0, 77) + '...' : value;
        context.report({ node, messageId: 'absolute', data: { value: display } });
      }
    }
    return {
      Literal(node) { check(node, node.value); },
      TemplateLiteral(node) {
        if (node.expressions.length !== 0) return;
        const raw = node.quasis.map((q) => q.value.cooked).join('');
        check(node, raw);
      },
    };
  },
};

export default rule;
