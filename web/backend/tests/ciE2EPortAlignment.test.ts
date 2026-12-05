import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('CI E2E port alignment', () => {
  it('starts, waits for, and configures Cypress against the same frontend port', () => {
    const workflow = parse(fs.readFileSync(
      path.join(repoRoot, '.github', 'workflows', 'ci.yml'),
      'utf8',
    ));
    const steps = workflow?.jobs?.['e2e-tests']?.steps || [];
    const cypressStep = steps.find((step: Record<string, unknown>) =>
      String(step.uses || '').startsWith('cypress-io/github-action@'));

    expect(cypressStep).toBeTruthy();
    const startCommand = String(cypressStep.with?.start || '');
    const startedPort = startCommand.match(/next start\s+-p\s+(\d+)/)?.[1];
    expect(startedPort).toBeTruthy();

    const expectedBaseUrl = `http://localhost:${startedPort}`;
    const waitTargets = String(cypressStep.with?.['wait-on'] || '')
      .split(',')
      .map((target: string) => target.trim());

    expect(waitTargets).toContain(expectedBaseUrl);
    expect(cypressStep.env?.CYPRESS_BASE_URL).toBe(expectedBaseUrl);
  });
});
