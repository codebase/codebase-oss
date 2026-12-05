// @ts-check
/**
 * @fileoverview Disallow `fs.writeFile` / `fs.writeFileSync` whose path
 * literal contains `generated-projects/` from anywhere outside the
 * services layer that owns project scaffolding.
 *
 * Routing writes through `services/projectService.js` keeps permissions,
 * snapshot hydration, cleanup, and sandbox handoff consistent.
 */

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow direct writes to generated-projects/ from outside the project service.',
      recommended: false,
    },
    messages: {
      noDirectWrite:
        "Don't write to generated-projects/ from outside services/projectService.js. Route through the service so permissions, snapshot hydration, and cleanup stay consistent.",
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename || context.getFilename();
    // Legit owners of generated-projects/ writes.
    const OWNERS = [
      'services/projectService.js',
      'services/buildSandbox.js',
      'services/nodeModulesCache.js',
    ];
    if (OWNERS.some((p) => filename.endsWith(p))) return {};

    return {
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (!node.value.includes('generated-projects/')) return;
        // Walk up to find an enclosing CallExpression.
        let parent = node.parent;
        while (parent && parent.type !== 'CallExpression') {
          parent = parent.parent;
        }
        if (!parent) return;
        const callee = parent.callee;
        let calleeName = '';
        if (callee.type === 'MemberExpression') {
          const objName =
            callee.object && callee.object.type === 'Identifier'
              ? callee.object.name
              : callee.object && callee.object.type === 'MemberExpression' &&
                  callee.object.property.type === 'Identifier'
                ? callee.object.property.name
                : '';
          const propName =
            callee.property.type === 'Identifier' ? callee.property.name : '';
          calleeName = `${objName}.${propName}`;
        } else if (callee.type === 'Identifier') {
          calleeName = callee.name;
        }
        if (/(^|\.)writeFile(Sync)?$/.test(calleeName)) {
          context.report({ node: parent, messageId: 'noDirectWrite' });
        }
      },
    };
  },
};

export default rule;
