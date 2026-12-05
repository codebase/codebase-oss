/**
 * scaffoldResolver — the compatibility surface over the LLM router.
 *
 * The old version of this file asserted regex behaviour ("does 'chatbot' match
 * the chatbot pattern"). That classifier is gone: selection is now a model
 * decision, so those assertions would have been testing a prompt, not code.
 *
 * What remains genuinely testable here is the contract every caller depends on:
 * the resolver delegates rather than deciding, pins and membership checks stay
 * synchronous and exact, and Base scaffolds are pinnable but never auto-picked.
 * The model-facing behaviour is covered in scaffoldRouter.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  routeScaffold: vi.fn(),
  routeGameScaffold: vi.fn(),
}));

vi.mock('../services/scaffoldRouter.js', async () => {
  const actual = await vi.importActual<any>('../services/scaffoldRouter.js');
  return {
    ...actual,
    routeScaffold: mocks.routeScaffold,
    routeGameScaffold: mocks.routeGameScaffold,
    DEFAULT_SCAFFOLD: 'scaffold-vanilla',
  };
});

import {
  resolveScaffoldFromQA,
  resolveGameScaffoldFromPrompt,
  isSupportedScaffold,
  isPinnableScaffold,
  isBaseScaffold,
  isGameScaffold,
  supportedScaffoldIds,
  DEFAULT_SCAFFOLD,
} from '../services/scaffoldResolver.js';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.routeScaffold.mockResolvedValue({
    scaffoldId: 'scaffold-vanilla', reason: 'default', source: 'llm', confidence: 1,
  });
  mocks.routeGameScaffold.mockResolvedValue(null);
});

describe('resolveScaffoldFromQA', () => {
  it('delegates the decision to the router, passing the Q&A through', async () => {
    const qa = [{ questionText: 'Which framework?', answer: 'React' }];

    await resolveScaffoldFromQA('build an app', qa);

    expect(mocks.routeScaffold).toHaveBeenCalledWith('build an app', { qaHistory: qa });
  });

  it("returns the router's answer verbatim", async () => {
    mocks.routeScaffold.mockResolvedValue({
      scaffoldId: 'scaffold-next', reason: 'conversational product', source: 'llm', confidence: 0.9,
    });

    const out = await resolveScaffoldFromQA('a support assistant');

    expect(out.scaffoldId).toBe('scaffold-next');
    expect(out.reason).toBe('conversational product');
  });

  it('defaults the Q&A history so callers may omit it', async () => {
    await resolveScaffoldFromQA('a landing page');
    expect(mocks.routeScaffold).toHaveBeenCalledWith('a landing page', { qaHistory: [] });
  });
});

describe('resolveGameScaffoldFromPrompt', () => {
  it('returns the id for a game prompt', async () => {
    mocks.routeGameScaffold.mockResolvedValue('scaffold-2d-platformer');
    expect(await resolveGameScaffoldFromPrompt('a platformer')).toBe('scaffold-2d-platformer');
  });

  it('returns null for an app prompt', async () => {
    expect(await resolveGameScaffoldFromPrompt('a dashboard')).toBeNull();
  });
});

describe('scaffold membership', () => {
  it('accepts every routable scaffold and rejects unknown ids', () => {
    for (const id of supportedScaffoldIds()) {
      expect(isSupportedScaffold(id), id).toBe(true);
    }
    expect(isSupportedScaffold('scaffold-does-not-exist')).toBe(false);
    expect(isSupportedScaffold(undefined as any)).toBe(false);
    expect(isSupportedScaffold(null as any)).toBe(false);
  });

  it('never auto-selects the Base scaffold but always allows pinning it', () => {
    expect(isBaseScaffold('scaffold-base')).toBe(true);
    // Not routable — the router must never return it from a freeform prompt.
    expect(isSupportedScaffold('scaffold-base')).toBe(false);
    // But pinnable — the Base builder launches the workspace with it chosen.
    expect(isPinnableScaffold('scaffold-base')).toBe(true);
    // The former per-recipe directories are gone; nothing may pin them.
    for (const id of ['scaffold-base-finance', 'scaffold-base-game', 'scaffold-base-social', 'scaffold-base-mint']) {
      expect(isBaseScaffold(id), id).toBe(false);
      expect(isPinnableScaffold(id), id).toBe(false);
    }
  });

  it('separates games from apps', () => {
    expect(isGameScaffold('scaffold-game')).toBe(true);
    expect(isGameScaffold('scaffold-3d-voxel')).toBe(true);
    expect(isGameScaffold('scaffold-next')).toBe(false);
    expect(isGameScaffold(undefined as any)).toBe(false);
  });

  it('keeps scaffold-vanilla as the platform default', () => {
    expect(DEFAULT_SCAFFOLD).toBe('scaffold-vanilla');
    expect(isSupportedScaffold(DEFAULT_SCAFFOLD)).toBe(true);
  });
});
