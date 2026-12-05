// @ts-check
/**
 * @fileoverview Forbid "drop the provider on first render" pattern in
 * provider/wrapper components. The classic anti-pattern that introduced
 * the 2026-04-26 hydration outage:
 *
 *   if (!mounted) return <>{children}</>;
 *   return <SomeProvider>{children}</SomeProvider>;
 *
 * On the first render (server pass + client first paint before useEffect
 * runs) `children` mount WITHOUT the provider in scope. Any descendant
 * calling a hook that requires that provider's context (`useAccount` for
 * Wagmi, `useQuery` for Convex, `trpc.x.useQuery` for tRPC) throws
 * synchronously, which the global error boundary catches as
 * "Something went wrong".
 *
 * The right way to defer browser-only init in a provider is to make the
 * provider itself SSR-safe (e.g. always render the context provider, gate
 * only the browser-touching subtree on a `mounted` flag). The wrapper
 * must never return bare children.
 *
 * The rule is scoped to `components/providers/**` because that's where
 * provider/wrapper components live in this codebase. False positives
 * would only happen if a true pass-through wrapper is placed there — in
 * which case the wrapper does not belong in the providers directory.
 *
 * @see web/components/providers/Web3Provider.tsx for the fixed shape.
 * @see web/cypress/e2e/provider-smoke.cy.ts for the runtime backstop.
 */

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow returning bare {children} from provider/wrapper components — drops context for descendants.',
      recommended: true,
    },
    messages: {
      bareFragment:
        'Provider component returns `<>{children}</>`. This drops context for descendants on first render and crashes any hook that needs the provider. Always wrap children in the provider; if the provider is not SSR-safe, fix the provider, not this wrapper.',
      bareIdentifier:
        'Provider component returns `children` directly. This drops context for descendants on first render. Always wrap children in the provider; if the provider is not SSR-safe, fix the provider, not this wrapper.',
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename || (typeof context.getFilename === 'function' ? context.getFilename() : '');
    // Only enforce inside the provider/wrapper home directory. Files
    // outside this scope (regular feature components) legitimately
    // pass children through; we don't want to flag those.
    if (!/components[\\/]+providers[\\/]+/.test(filename)) {
      return {};
    }

    /**
     * A JSX fragment counts as "bare children" if it has exactly one
     * child and that child is `{children}` or `{props.children}`.
     */
    function isBareChildrenFragment(node) {
      if (!node || node.type !== 'JSXFragment') return false;
      // Fragments may carry whitespace JSXText siblings; ignore those.
      const meaningful = node.children.filter((c) => {
        if (c.type === 'JSXText') return c.value.trim().length > 0;
        return true;
      });
      if (meaningful.length !== 1) return false;
      const only = meaningful[0];
      if (only.type !== 'JSXExpressionContainer') return false;
      return isChildrenIdentifier(only.expression);
    }

    function isChildrenIdentifier(expr) {
      if (!expr) return false;
      if (expr.type === 'Identifier') return expr.name === 'children';
      if (
        expr.type === 'MemberExpression' &&
        !expr.computed &&
        expr.property.type === 'Identifier' &&
        expr.property.name === 'children'
      ) {
        return true;
      }
      return false;
    }

    return {
      ReturnStatement(node) {
        const arg = node.argument;
        if (!arg) return;
        if (arg.type === 'JSXFragment' && isBareChildrenFragment(arg)) {
          context.report({ node, messageId: 'bareFragment' });
          return;
        }
        if (isChildrenIdentifier(arg)) {
          context.report({ node, messageId: 'bareIdentifier' });
        }
      },
      // Catch arrow-function shorthand: `() => <>{children}</>`
      ArrowFunctionExpression(node) {
        if (!node.body || node.body.type === 'BlockStatement') return;
        if (node.body.type === 'JSXFragment' && isBareChildrenFragment(node.body)) {
          context.report({ node: node.body, messageId: 'bareFragment' });
          return;
        }
        if (isChildrenIdentifier(node.body)) {
          context.report({ node: node.body, messageId: 'bareIdentifier' });
        }
      },
    };
  },
};

export default rule;
