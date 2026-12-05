// @ts-check
/**
 * @fileoverview Forbid `dangerouslySetInnerHTML` (React) and direct
 * `.innerHTML = ...` / `.outerHTML = ...` assignments in generated code.
 *
 * Generated projects ship to end users; XSS sinks introduced by the
 * model are the most common security issue we see. Disallow the sink
 * outright — escape hatches must go through a sanitizer wrapper that
 * the project explicitly imports.
 */

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow dangerouslySetInnerHTML and direct innerHTML/outerHTML assignments.',
      recommended: true,
    },
    messages: {
      jsxProp:
        'dangerouslySetInnerHTML is an XSS sink. Render text or use a sanitizer wrapper.',
      domAssignment:
        'Direct {{prop}} assignment is an XSS sink. Use textContent or a sanitizer.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name && node.name.name === 'dangerouslySetInnerHTML') {
          context.report({ node, messageId: 'jsxProp' });
        }
      },
      AssignmentExpression(node) {
        const left = node.left;
        if (
          left.type === 'MemberExpression' &&
          left.property.type === 'Identifier' &&
          (left.property.name === 'innerHTML' || left.property.name === 'outerHTML')
        ) {
          context.report({
            node,
            messageId: 'domAssignment',
            data: { prop: left.property.name },
          });
        }
      },
    };
  },
};

export default rule;
