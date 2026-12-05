/**
 * Free Build Service — surface test.
 *
 * Anonymous visitors get exactly one complete build before sign-in (founder
 * decision, audit §10 #2). The older per-turn anonymous pool (10 "free
 * turns") was a second currency on top of that gate and is gone; only the
 * build-level helpers remain.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
}));

import * as freeTurnService from '../services/freeTurnService.js';

describe('freeTurnService surface', () => {
  it('exposes only the one-free-build gate', () => {
    expect(Object.keys(freeTurnService).sort()).toEqual([
      'canStartBuild',
      'isPostFirstBuild',
      'markBuildDone',
      'markBuildFailed',
    ]);
  });
});
