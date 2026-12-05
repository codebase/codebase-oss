/**
 * Regression guardrail for B-7 (Q-3 burn-down).
 *
 * Asserts the ws-handler module files no longer carry the blanket
 * file-scope `eslint-disable @typescript-eslint/no-explicit-any` header
 * that was previously hiding payload-shape drift.
 *
 * A true discriminated-union exhaustiveness test would require enumerating
 * every backend event type, which is tracked as follow-up. The WsPayload
 * alias introduced in types.ts is the one remaining intentional `any`, and
 * that line carries a narrow line-scoped disable with rationale.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = __dirname;
const HANDLER_FILES = [
  'attemptHandlers.ts',
  'buildHandlers.ts',
  'chatHandlers.ts',
  'fileHandlers.ts',
  'metadataHandlers.ts',
  'presenceHandlers.ts',
  'sessionHandlers.ts',
];

describe('wsHandlers types (B-7)', () => {
  for (const f of HANDLER_FILES) {
    it(`${f} carries no file-scope eslint-disable for no-explicit-any`, () => {
      const src = readFileSync(join(DIR, f), 'utf-8');
      expect(src).not.to.match(/\/\* eslint-disable @typescript-eslint\/no-explicit-any \*\//);
    });

    it(`${f} uses WsPayload instead of raw any for handler parameters`, () => {
      const src = readFileSync(join(DIR, f), 'utf-8');
      // Reject lingering `: any` on handler parameter lists (heuristic: "_ctx"
      // always appears adjacent on handler signatures).
      expect(src).not.to.match(/\bdata: any\b/);
      expect(src).not.to.match(/\b_data: any\b/);
    });
  }

  it('types.ts exposes WsPayload', () => {
    const src = readFileSync(join(DIR, 'types.ts'), 'utf-8');
    expect(src).to.match(/export type WsPayload\b/);
  });

  it('no handler file is missing (sanity — rename/delete must update this list)', () => {
    const actual = readdirSync(DIR).filter(
      (f) => f.endsWith('Handlers.ts') && !f.endsWith('.test.ts'),
    );
    expect(new Set(actual)).toEqual(new Set(HANDLER_FILES));
  });
});
