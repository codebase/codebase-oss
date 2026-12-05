import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import { isToolFailure, VERIFICATION_CMD_RE } from '../agent/toolOutcome.js';

describe('isToolFailure — the shared classifier (audit A3)', () => {
  it('detects framework and freeform error prefixes', () => {
    expect(isToolFailure('Error: "path" parameter is required.')).toBe(true);
    expect(isToolFailure('Error writing src/app.js: EACCES')).toBe(true);
    expect(isToolFailure('Error creating table "users": No backend for app')).toBe(true);
  });

  it('detects guard refusals — a refused command is not a success', () => {
    expect(isToolFailure('REFUSED: npm run build collides with the running dev server')).toBe(true);
  });

  it('detects shell failures by their exit-code trailer, not a prefix', () => {
    // Failed shell output is raw stdout/stderr with a trailer — the old
    // startsWith("Error:") check classified every failed command a success,
    // so the consecutive-failure breaker could never trip on shell.
    expect(isToolFailure('sh: vite: command not found\n\nExit code: 127 | Wall time: 0.2s')).toBe(true);
    expect(isToolFailure('build output here\n\nCommand timed out after 60s (limit: 60s)\nExit code: SIGTERM')).toBe(true);
  });

  it('treats ordinary successes as successes', () => {
    expect(isToolFailure('Wrote src/app.js (1.2 KB)')).toBe(false);
    expect(isToolFailure('All 34 tests passed\n\nExit code: 0 | Wall time: 3s')).toBe(false);
    expect(isToolFailure('Matches for "foo":\n\nsrc/app.js:3:foo()')).toBe(false);
  });

  it('shares one verification-command vocabulary between loop and governor', () => {
    for (const cmd of ['npx tsc', 'npm run lint', 'pnpm typecheck', 'yarn test', 'bun test', 'npm run codebase:check', 'vitest run']) {
      expect(VERIFICATION_CMD_RE.test(cmd)).toBe(true);
    }
    expect(VERIFICATION_CMD_RE.test('rm -rf node_modules')).toBe(false);
  });
});
