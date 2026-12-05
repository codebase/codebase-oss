// @ts-check
/**
 * @fileoverview Fail lint when a file under `backend/agent/tools/` defines a
 * tool whose name is not referenced by `backend/agent/toolHandlers.js`.
 *
 * Catches the "new tool file added, forgot to wire it into the registry"
 * silent-dead-code failure mode. Currently the repo does not have a
 * `backend/agent/tools/` directory — this rule is a no-op until it does,
 * at which point it activates without further configuration.
 */
import { readFileSync, statSync } from 'fs';
import path from 'path';

let cachedRegistryText = null;
let cachedRegistryMtime = 0;

function loadRegistry(cwd) {
  const registryPath = path.join(cwd, 'backend/agent/toolHandlers.js');
  try {
    // Re-read if mtime changed, otherwise serve from cache.
    // Cheap: one stat call per file linted.
    const mtime = statSync(registryPath).mtimeMs;
    if (cachedRegistryText && mtime === cachedRegistryMtime) {
      return cachedRegistryText;
    }
    cachedRegistryText = readFileSync(registryPath, 'utf-8');
    cachedRegistryMtime = mtime;
    return cachedRegistryText;
  } catch {
    return null;
  }
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require new tool files under backend/agent/tools/ to be wired into toolHandlers.js.',
      recommended: false,
    },
    messages: {
      notRegistered:
        "Tool '{{name}}' is not registered in backend/agent/toolHandlers.js. Add it to the createToolHandlers() registry.",
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename || context.getFilename();
    if (!filename.includes('/backend/agent/tools/')) return {};
    if (!filename.endsWith('.js') && !filename.endsWith('.mjs')) return {};

    const cwd = context.cwd || context.getCwd();
    const registryText = loadRegistry(cwd);
    if (registryText == null) return {}; // fail open

    return {
      ExportDefaultDeclaration(node) {
        let name;
        const decl = node.declaration;
        if (decl.type === 'FunctionDeclaration' && decl.id) {
          name = decl.id.name;
        } else if (decl.type === 'Identifier') {
          name = decl.name;
        } else if (
          decl.type === 'ObjectExpression'
        ) {
          // `export default { name: 'foo', handler }` — try to find a `name`
          // property whose value is a string literal.
          for (const prop of decl.properties) {
            if (
              prop.type === 'Property' &&
              !prop.computed &&
              ((prop.key.type === 'Identifier' && prop.key.name === 'name') ||
                (prop.key.type === 'Literal' && prop.key.value === 'name')) &&
              prop.value.type === 'Literal' &&
              typeof prop.value.value === 'string'
            ) {
              name = prop.value.value;
              break;
            }
          }
        }
        if (!name) return;
        if (!registryText.includes(name)) {
          context.report({
            node,
            messageId: 'notRegistered',
            data: { name },
          });
        }
      },
    };
  },
};

export default rule;
