import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

describe('native build admission ordering', () => {
  it('does not initialize or increment the build turn before admission passes', () => {
    const source = readFileSync(fileURLToPath(
      new URL('../agent/nativeStreamProcessor.js', import.meta.url),
    ), 'utf8');
    const inner = source.slice(source.indexOf('async function _runBuildTurnInner'));

    const gate = inner.indexOf('await runBuildAccessGates');
    const halted = inner.indexOf('if (access.halted) return;');
    const initialize = inner.indexOf('initializeBuildTurn(session, controller)');

    expect(gate).toBeGreaterThan(-1);
    expect(halted).toBeGreaterThan(gate);
    expect(initialize).toBeGreaterThan(halted);
  });
});
