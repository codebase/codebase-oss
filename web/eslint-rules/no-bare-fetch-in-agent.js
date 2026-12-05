// @ts-check
/**
 * @fileoverview Disallow bare `fetch()` in web/backend/agent/.
 *
 * New agent code should route network calls through a centralized helper
 * (planned: `backend/lib/fetchWithRetry.js`) so that retry, timeout, and
 * idle-detection semantics stay consistent with the streaming providers.
 *
 * Until that helper lands, this rule acts as a forcing function — real
 * streaming files are allowlisted inline; every other call should be
 * flagged so we don't grow more ad-hoc raw-fetch surface.
 *
 * Template: chef/eslint-rules/no-global-fetch.js
 */

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow bare fetch() in backend/agent/. Use lib/fetchWithRetry.',
      recommended: false,
    },
    messages: {
      noBareFetch:
        "Don't use the global fetch() in backend/agent/. Use the centralized helper (backend/lib/fetchWithRetry.js) so timeout, retry, and idle detection are consistent.",
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename || context.getFilename();
    if (!filename.includes('/backend/agent/')) return {};

    // Files that legitimately need the native fetch (SSE streaming,
    // ReadableStream access, dispatchers for provider streams).
    const ALLOWLIST = [
      'streamParser.js',
      'anthropicProvider.js',
      'providers.js',
      // Demo/throwaway test harness — writes fixture files with raw fetch
      // strings inside template literals; not real network calls.
      'test-agent.js',
      // toolHandlers.js is the existing registry of agent tools. It makes
      // outbound calls to Tavily, AIPowerGrid, and user-supplied URLs. A
      // follow-up can migrate these to fetchWithRetry once it exists.
      'toolHandlers.js',
    ];
    if (ALLOWLIST.some((f) => filename.endsWith(f))) return {};

    const importedFetchNames = new Set();

    return {
      ImportDeclaration(node) {
        if (
          typeof node.source.value === 'string' &&
          (node.source.value.includes('fetchWithRetry') ||
            node.source.value === 'undici')
        ) {
          for (const spec of node.specifiers) {
            if (
              spec.type === 'ImportSpecifier' &&
              spec.imported.type === 'Identifier' &&
              spec.imported.name === 'fetch'
            ) {
              importedFetchNames.add(spec.local.name);
            }
          }
        }
      },
      Identifier(node) {
        if (node.name !== 'fetch') return;
        if (importedFetchNames.has('fetch')) return;
        const parent = node.parent;
        if (!parent) return;
        if (parent.type === 'ImportSpecifier') return;
        if (parent.type === 'ImportDeclaration') return;
        // Skip property access like `obj.fetch`
        if (parent.type === 'MemberExpression' && parent.property === node) {
          return;
        }
        // Skip property keys / shorthand in object literals
        if (parent.type === 'Property' && parent.key === node && !parent.computed) {
          return;
        }
        // Skip variable declarator names: `const fetch = ...`
        if (parent.type === 'VariableDeclarator' && parent.id === node) {
          return;
        }
        // Only flag when it's actually used as a value/callee.
        // Most commonly: CallExpression callee.
        if (parent.type === 'CallExpression' && parent.callee === node) {
          context.report({ node, messageId: 'noBareFetch' });
        }
      },
    };
  },
};

export default rule;
