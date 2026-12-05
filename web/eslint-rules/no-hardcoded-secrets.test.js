// @ts-check
import { RuleTester } from 'eslint';
import rule from './no-hardcoded-secrets.js';

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('no-hardcoded-secrets', rule, {
  valid: [
    { code: `const apiKey = process.env.API_KEY;` },
    { code: `const apiKey = 'your-api-key-here';` },
    { code: `const note = 'This is a long sentence describing a token, but no secret.';` },
    { code: `const obj = { description: 'Use AKIA in docs as an example placeholder' };` },
    // High-entropy but not assigned to a secret-named identifier
    { code: `const hash = 'abcdef1234567890abcdef1234567890abcdef1234567890';` },
  ],
  invalid: [
    {
      code: `const k = 'AKIAIOSFODNN7XYZWQRT';`,
      errors: [{ messageId: 'knownSecret' }],
    },
    {
      code: `const tok = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD';`,
      errors: [{ messageId: 'knownSecret' }],
    },
    {
      code: `const k = 'sk-ant-aBcDeFgHiJkLmNoPqRsTuVwX1234567890';`,
      errors: [{ messageId: 'knownSecret' }],
    },
    {
      code: `const apiKey = 'ZmFrZUtleVZhbHVlVGhhdElzVmVyeUxvbmdBbmRSYW5kb20xMjM=';`,
      errors: [{ messageId: 'namedSecret' }],
    },
    {
      code: `const config = { secret: 'aBcDeFgHiJkLmNoPqRsTuVwXyZ012345678901AbCd' };`,
      errors: [{ messageId: 'namedSecret' }],
    },
    {
      code: `const PEM = '-----BEGIN RSA PRIVATE KEY-----\\nMIIEpA...';`,
      // Both knownSecret (PEM regex) and namedSecret may fire on the literal/value;
      // assert the primary classification.
      errors: [{ messageId: 'knownSecret' }],
    },
  ],
});

console.log('no-hardcoded-secrets: all tests passed');
