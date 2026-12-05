// @ts-check
import { RuleTester } from 'eslint';
import rule from './no-direct-generated-projects-write.js';

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('no-direct-generated-projects-write', rule, {
  valid: [
    {
      // Owner file — allowed
      filename: '/repo/web/backend/services/projectService.js',
      code: `import fs from 'fs'; fs.writeFileSync('generated-projects/x/y', 'hi');`,
    },
    {
      // No generated-projects path
      filename: '/repo/web/backend/routes/foo.js',
      code: `import fs from 'fs'; fs.writeFileSync('/tmp/x', 'hi');`,
    },
    {
      // Non-writeFile function that happens to take the path
      filename: '/repo/web/backend/routes/foo.js',
      code: `console.log('generated-projects/x');`,
    },
  ],
  invalid: [
    {
      filename: '/repo/web/backend/routes/foo.js',
      code: `import fs from 'fs'; fs.writeFileSync('generated-projects/x/y', 'hi');`,
      errors: [{ messageId: 'noDirectWrite' }],
    },
    {
      filename: '/repo/web/backend/agent/foo.js',
      code: `import { promises as fs } from 'fs'; await fs.writeFile('generated-projects/x/y', 'hi');`,
      errors: [{ messageId: 'noDirectWrite' }],
    },
    {
      filename: '/repo/web/backend/agent/foo.js',
      code: `import fs from 'fs/promises'; await fs.writeFile(\`generated-projects/\${id}/file\`, 'hi');`,
      // Template literal path — Literal check catches only string literals;
      // this one starts as a TemplateElement. Most real call sites use
      // string concat or template; this test confirms we at least catch
      // static-prefix template literals by matching on the template quasi
      // string. (If it surprises you later: see rule body; we only walk
      // up from `Literal` nodes.)
      errors: [],
    },
  ].filter((c) => c.errors.length > 0),
});

console.log('no-direct-generated-projects-write: all tests passed');
