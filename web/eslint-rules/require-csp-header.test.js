// @ts-check
import { RuleTester } from 'eslint';
import rule from './require-csp-header.js';

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
  },
});

tester.run('require-csp-header', rule, {
  valid: [
    {
      code: "export default { headers: async () => [{ source: '/:all*', headers: [{ key: 'Content-Security-Policy', value: \"default-src 'self'\" }] }] };",
      filename: 'next.config.mjs',
    },
    {
      // Non-targeted file — rule is a no-op
      code: "export default {};",
      filename: 'random.js',
    },
    {
      // Middleware that references CSP via a helper import counts
      code: "import { cspHeaders } from './lib/headers'; // Content-Security-Policy bundle\nexport function middleware() {}",
      filename: 'middleware.ts',
    },
  ],
  invalid: [
    {
      code: 'export default { reactStrictMode: true };',
      filename: 'next.config.js',
      errors: [{ messageId: 'missing' }],
    },
    {
      code: 'export function middleware() { return new Response(); }',
      filename: 'middleware.js',
      errors: [{ messageId: 'missing' }],
    },
  ],
});

console.log('require-csp-header tests passed');
