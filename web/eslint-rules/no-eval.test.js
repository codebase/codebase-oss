// @ts-check
import { RuleTester } from 'eslint';
import rule from './no-eval.js';

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('no-eval', rule, {
  valid: [
    { code: `setTimeout(() => doThing(), 100);` },
    { code: `const fn = (x) => x + 1;` },
    { code: `const obj = { eval: () => {} }; obj.eval();` },
  ],
  invalid: [
    { code: `eval('1 + 1');`, errors: [{ messageId: 'eval' }] },
    { code: `(0, eval)('window');`, errors: [{ messageId: 'indirectEval' }] },
    { code: `const f = new Function('return 1');`, errors: [{ messageId: 'newFunction' }] },
    { code: `setTimeout('doStuff()', 100);`, errors: [{ messageId: 'stringTimer' }] },
    { code: `setInterval(\`tick()\`, 100);`, errors: [{ messageId: 'stringTimer' }] },
  ],
});

console.log('no-eval: all tests passed');
