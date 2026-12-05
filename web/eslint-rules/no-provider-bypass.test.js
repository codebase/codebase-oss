// @ts-check
import { RuleTester } from 'eslint';
import rule from './no-provider-bypass.js';

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const PROVIDER_FILE = 'web/components/providers/ClientWeb3Wrapper.tsx';
const NON_PROVIDER_FILE = 'web/components/layout/MarketingLayout.tsx';

tester.run('no-provider-bypass', rule, {
  valid: [
    // The fixed ClientWeb3Wrapper shape — always wrap children in the provider.
    {
      filename: PROVIDER_FILE,
      code: `
        export function W({ children }) {
          return <Web3Provider>{children}</Web3Provider>;
        }
      `,
    },
    // Provider-side conditional that varies which provider wraps, but
    // ALWAYS wraps. Acceptable: descendants never see bare children.
    {
      filename: PROVIDER_FILE,
      code: `
        export function W({ children }) {
          if (mode === 'a') return <ProviderA>{children}</ProviderA>;
          return <ProviderB>{children}</ProviderB>;
        }
      `,
    },
    // Same anti-pattern, but in a feature component (not under
    // components/providers/). Out of rule scope — feature components
    // pass children through all the time.
    {
      filename: NON_PROVIDER_FILE,
      code: `
        export function PassThrough({ children }) {
          if (!mounted) return <>{children}</>;
          return <Wrapper>{children}</Wrapper>;
        }
      `,
    },
    // Arrow-function pass-through outside the providers dir — fine.
    {
      filename: NON_PROVIDER_FILE,
      code: `const X = ({ children }) => <>{children}</>;`,
    },
    // Provider that renders without using the children identifier at
    // all (e.g. early return on a guard). Not the anti-pattern this
    // rule targets.
    {
      filename: PROVIDER_FILE,
      code: `
        export function W({ children }) {
          if (!isReady) return null;
          return <P>{children}</P>;
        }
      `,
    },
  ],
  invalid: [
    // The exact 2026-04-03 anti-pattern.
    {
      filename: PROVIDER_FILE,
      code: `
        export function W({ children }) {
          if (!mounted) {
            return <>{children}</>;
          }
          return <Web3Provider>{children}</Web3Provider>;
        }
      `,
      errors: [{ messageId: 'bareFragment' }],
    },
    // Variant: bare {children} return without any condition.
    {
      filename: PROVIDER_FILE,
      code: `
        export function W({ children }) {
          return <>{children}</>;
        }
      `,
      errors: [{ messageId: 'bareFragment' }],
    },
    // Variant: returning the bare identifier (no fragment).
    {
      filename: PROVIDER_FILE,
      code: `
        export function W({ children }) {
          if (!mounted) return children;
          return <P>{children}</P>;
        }
      `,
      errors: [{ messageId: 'bareIdentifier' }],
    },
    // Variant: arrow function body shorthand.
    {
      filename: PROVIDER_FILE,
      code: `const W = ({ children }) => <>{children}</>;`,
      errors: [{ messageId: 'bareFragment' }],
    },
    // Variant: props.children form.
    {
      filename: PROVIDER_FILE,
      code: `
        export function W(props) {
          if (!mounted) return <>{props.children}</>;
          return <P>{props.children}</P>;
        }
      `,
      errors: [{ messageId: 'bareFragment' }],
    },
  ],
});

console.log('no-provider-bypass: all tests passed');
