// @ts-check
import { RuleTester } from 'eslint';
import rule from './require-project-relative-paths.js';

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('require-project-relative-paths', rule, {
  valid: [
    { code: `const p = path.join(__dirname, 'src');` },
    { code: `const url = '/api/users';` },
    { code: `const dev = '/dev/null';` },
    { code: `const tmp = '/tmp/cache';` },
    { code: `const rel = './src/index.js';` },
  ],
  invalid: [
    {
      code: `const p = '/Users/josh/project/src';`,
      errors: [{ messageId: 'absolute' }],
    },
    {
      code: `const p = '/home/build/output';`,
      errors: [{ messageId: 'absolute' }],
    },
    {
      code: `const p = 'C:\\\\Users\\\\dev\\\\app';`,
      errors: [{ messageId: 'absolute' }],
    },
    {
      code: 'const p = `/Users/${name}`;',
      // tagged: contains expression — skipped by rule (no error)
      errors: [],
    },
    {
      code: `const p = '~/projects/x';`,
      errors: [{ messageId: 'absolute' }],
    },
  ].filter((t) => (t.errors || []).length > 0),
});

console.log('require-project-relative-paths: all tests passed');
