// @ts-check
import { RuleTester } from 'eslint';
import rule from './no-dangerous-innerhtml.js';

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run('no-dangerous-innerhtml', rule, {
  valid: [
    { code: `const Foo = () => <div>{text}</div>;` },
    { code: `el.textContent = "hello";` },
    { code: `const a = { innerHTML: "ignored on plain object literal key" };` },
  ],
  invalid: [
    {
      code: `const Foo = () => <div dangerouslySetInnerHTML={{ __html: html }} />;`,
      errors: [{ messageId: 'jsxProp' }],
    },
    {
      code: `el.innerHTML = "<b>x</b>";`,
      errors: [{ messageId: 'domAssignment' }],
    },
    {
      code: `node.outerHTML = userInput;`,
      errors: [{ messageId: 'domAssignment' }],
    },
  ],
});

console.log('no-dangerous-innerhtml: all tests passed');
