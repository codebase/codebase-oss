// @ts-check
import { RuleTester } from 'eslint';
import rule from './no-bare-fetch-in-agent.js';

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('no-bare-fetch-in-agent', rule, {
  valid: [
    {
      filename: '/repo/web/backend/agent/foo.js',
      code: `import { fetch } from '../lib/fetchWithRetry.js';\nfetch('https://x');`,
    },
    {
      filename: '/repo/web/backend/agent/streamParser.js',
      code: `fetch('https://x');`,
    },
    {
      filename: '/repo/web/backend/agent/anthropicProvider.js',
      code: `fetch('https://x');`,
    },
    {
      filename: '/repo/web/components/Button.tsx',
      code: `fetch('/api');`,
    },
    {
      // Property access is fine
      filename: '/repo/web/backend/agent/foo.js',
      code: `const obj = { fetch: () => {} }; obj.fetch();`,
    },
  ],
  invalid: [
    {
      filename: '/repo/web/backend/agent/newFile.js',
      code: `fetch('https://x');`,
      errors: [{ messageId: 'noBareFetch' }],
    },
    {
      filename: '/repo/web/backend/agent/other.js',
      code: `async function f() { const r = await fetch('https://x'); return r; }`,
      errors: [{ messageId: 'noBareFetch' }],
    },
  ],
});

console.log('no-bare-fetch-in-agent: all tests passed');
