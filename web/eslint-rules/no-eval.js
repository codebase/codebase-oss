// @ts-check
/**
 * @fileoverview Disallow `eval()`, `new Function(...)`, `setTimeout/setInterval`
 * with a string body, and indirect-eval (`(0, eval)(...)`).
 *
 * Dynamic code execution is a sandbox escape vector and an XSS amplifier;
 * generated projects should never need it. (ESLint core ships `no-eval`
 * but not `no-implied-eval` by default — this rule unifies them so the
 * generated-code preset only has to enable a single name.)
 */

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow eval, new Function, and string-bodied setTimeout/setInterval.',
      recommended: true,
    },
    messages: {
      eval: 'eval() is forbidden in generated code.',
      indirectEval: 'Indirect eval (0, eval)(...) is forbidden in generated code.',
      newFunction: 'new Function(...) is dynamic code execution; use a real function.',
      stringTimer: 'String-bodied {{name}} is implied eval. Pass a function instead.',
    },
    schema: [],
  },
  create(context) {
    function isStringish(node) {
      if (!node) return false;
      if (node.type === 'Literal' && typeof node.value === 'string') return true;
      if (node.type === 'TemplateLiteral') return true;
      return false;
    }
    return {
      CallExpression(node) {
        const callee = node.callee;
        // eval(...)
        if (callee.type === 'Identifier' && callee.name === 'eval') {
          context.report({ node, messageId: 'eval' });
          return;
        }
        // (0, eval)(...) — SequenceExpression callee
        if (callee.type === 'SequenceExpression') {
          const last = callee.expressions[callee.expressions.length - 1];
          if (last && last.type === 'Identifier' && last.name === 'eval') {
            context.report({ node, messageId: 'indirectEval' });
            return;
          }
        }
        // setTimeout/setInterval/setImmediate with string body
        if (
          callee.type === 'Identifier' &&
          (callee.name === 'setTimeout' ||
            callee.name === 'setInterval' ||
            callee.name === 'setImmediate')
        ) {
          if (node.arguments.length > 0 && isStringish(node.arguments[0])) {
            context.report({
              node,
              messageId: 'stringTimer',
              data: { name: callee.name },
            });
          }
        }
      },
      NewExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'Function') {
          context.report({ node, messageId: 'newFunction' });
        }
      },
    };
  },
};

export default rule;
