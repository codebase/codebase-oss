/**
 * The model gets ONE instruction about verification: the platform builds,
 * type-checks and browser-tests the app after the loop; the model makes it
 * run and finishes, and the single check it may run is `npm run codebase:check`
 * once (the governor's scaffold-check completion rule rewards exactly that).
 * The prompt used to say five different things — run the build or tests,
 * re-verify after every fix, run build/test/lint per scaffold — while the
 * command guard refused `npm run build` and the governor told it to stop.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import { composeSystemPrompt } from '../agent/prompts/system.js';
import { buildSystemPrompt } from '../agent/systemPrompt.js';

let dir: string;

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'verify-instruction-')));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const CONTRADICTIONS = [
  'run the build or tests',
  'Verify your work',
  'fix and re-verify',
  'Before reporting work as done, verify it',
  'run the build, check the output',
  'minimum verification',
  'Tests: `npm run test`',
  'Lint: `npm run lint`',
  'run one focused verification pass',
  '`npx tsc`, `npm run codebase:check`',
];

describe('the one verification instruction', () => {
  it('tells the model once that the platform verifies and codebase:check runs once', () => {
    const prompt = composeSystemPrompt();
    const section = prompt.slice(prompt.indexOf('## How to Work'), prompt.indexOf('## Scope & Quality'));
    expect(section).toContain('The platform builds, type-checks and browser-tests your app after you finish');
    expect(section).toContain('`npm run codebase:check` once');
    expect(section.match(/codebase:check/g)).toHaveLength(1);
    for (const phrase of CONTRADICTIONS) expect(prompt).not.toContain(phrase);
  });

  it.each(['scaffold-react', 'scaffold-game', 'scaffold-next'])(
    'keeps the %s orientation from inviting its own build, test or lint runs',
    async (scaffoldId) => {
      const prompt = await buildSystemPrompt({ projectRoot: dir, scaffoldId, backendToolsAvailable: false });
      for (const phrase of CONTRADICTIONS) expect(prompt).not.toContain(phrase);
      expect(prompt).not.toMatch(/Build: `npm run build` emits/);
    },
  );
});
