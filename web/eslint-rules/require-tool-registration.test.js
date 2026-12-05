// @ts-check
import { RuleTester } from 'eslint';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import rule from './require-tool-registration.js';

const originalCwd = process.cwd();
const fixture = mkdtempSync(path.join(tmpdir(), 'codebase-tool-registration-'));
mkdirSync(path.join(fixture, 'backend/agent'), { recursive: true });
writeFileSync(path.join(fixture, 'backend/agent/toolHandlers.js'), 'export const registeredFixtureTool = () => {};\n');
process.chdir(fixture);

try {
  const tester = new RuleTester({
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
  });

  // A dedicated registry fixture keeps rule coverage independent of app tools.
  tester.run('require-tool-registration', rule, {
    valid: [
      {
        // Not in tools/ - always valid
        filename: '/repo/web/backend/agent/foo.js',
        code: `export default function myTool() {}`,
      },
      {
        filename: '/repo/web/backend/agent/tools/registeredFixtureTool.js',
        code: `export default function registeredFixtureTool() {}`,
      },
    ],
    invalid: [
      {
        filename: '/repo/web/backend/agent/tools/definitelyNotRegistered.js',
        code: `export default function definitelyNotRegisteredXYZ() {}`,
        errors: [{ messageId: 'notRegistered' }],
      },
    ],
  });

  console.log('require-tool-registration: all tests passed');
} finally {
  process.chdir(originalCwd);
  rmSync(fixture, { recursive: true, force: true });
}
