/**
 * LLM scaffold router.
 *
 * The model's judgement cannot be unit-tested — what IS testable, and what
 * actually protects the build pipeline, is everything around the call: that a
 * hallucinated id never reaches the cloning step, that an outage degrades
 * instead of throwing, that a user's explicit pin is never overridden, and that
 * routing is asked once per prompt rather than once per pipeline stage.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  glueChat: vi.fn(),
  isGlueAvailable: vi.fn(() => true),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock('../glue/glueClient.js', () => ({
  glueChat: mocks.glueChat,
  isGlueAvailable: mocks.isGlueAvailable,
}));
vi.mock('../lib/logger.js', () => ({ createLogger: () => mocks.logger }));

import {
  routeScaffold,
  routeGameScaffold,
  isGameScaffold,
  _clearScaffoldRouterCache,
} from '../services/scaffoldRouter.js';
import { SCAFFOLD_CATALOG, catalogPromptBlock } from '../services/scaffoldCatalog.js';

const reply = (obj: unknown) => ({ content: JSON.stringify(obj) });

beforeEach(() => {
  vi.clearAllMocks();
  _clearScaffoldRouterCache();
  mocks.isGlueAvailable.mockReturnValue(true);
});

describe('routeScaffold — the model decides', () => {
  it("returns the model's choice with its reason", async () => {
    mocks.glueChat.mockResolvedValue(
      reply({ scaffoldId: 'scaffold-3d-physics', reason: 'weight is the mechanic', confidence: 0.9 }),
    );

    const out = await routeScaffold('roll a ball around and knock stuff over');

    expect(out.scaffoldId).toBe('scaffold-3d-physics');
    expect(out.source).toBe('llm');
    expect(out.confidence).toBe(0.9);
  });

  it('routes a Svelte request to the vanilla scaffold now that no Svelte scaffold exists', async () => {
    mocks.glueChat.mockResolvedValue(
      reply({ scaffoldId: 'scaffold-vanilla', reason: 'no Svelte scaffold; vanilla is the closest fit', confidence: 0.9 }),
    );

    const out = await routeScaffold('build it in Svelte');

    expect(out).toMatchObject({ scaffoldId: 'scaffold-vanilla', source: 'llm' });
    const [messages] = mocks.glueChat.mock.calls[0]!;
    const userMsg = (messages as any[])[1].content as string;
    expect(userMsg).not.toContain('scaffold-svelte');
    expect(userMsg).toMatch(/closest fit when the user asks for Svelte/);
  });

  it('hands the model the whole catalog, so a new scaffold is routable with no prompt edit', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'site', confidence: 1 }));

    await routeScaffold('a landing page');

    const [messages] = mocks.glueChat.mock.calls[0]!;
    const userMsg = (messages as any[])[1].content as string;
    for (const entry of SCAFFOLD_CATALOG) {
      expect(userMsg).toContain(entry.id);
    }
  });

  it('routes at temperature 0 so the same prompt is stable across builds', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-game', reason: 'game', confidence: 1 }));

    await routeScaffold('a snake game');

    const [, opts] = mocks.glueChat.mock.calls[0]!;
    expect((opts as any).temperature).toBe(0);
    expect((opts as any).responseFormat).toEqual({ type: 'json_object' });
  });

  it('tolerates a fenced or chatty reply', async () => {
    mocks.glueChat.mockResolvedValue({
      content: 'Sure!\n```json\n{"scaffoldId":"scaffold-3d-fps","reason":"first person","confidence":0.8}\n```',
    });

    expect((await routeScaffold('an fps')).scaffoldId).toBe('scaffold-3d-fps');
  });
});

describe('routeScaffold — a bad answer never reaches the build', () => {
  it('falls back when the model invents a scaffold id', async () => {
    mocks.glueChat.mockResolvedValue(
      reply({ scaffoldId: 'scaffold-unreal-engine', reason: 'made up', confidence: 0.99 }),
    );

    const out = await routeScaffold('a 3d game');

    expect(out.source).toBe('fallback');
    // A 3D brief must never degrade onto the 2D KAPLAY skeleton.
    expect(out.scaffoldId).toBe('scaffold-3d-arena');
    expect(mocks.logger.error).toHaveBeenCalled();
  });

  it('asks the glue chain to reject replies without a routable scaffold id', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-3d-runner', reason: 'runner', confidence: 0.8 }));

    await routeScaffold('A 3D space runner game where you dodge asteroids');

    const { accept } = mocks.glueChat.mock.calls[0][1];
    expect(accept(JSON.stringify({ reason: 'no id' }))).toBe(false);
    expect(accept('')).toBe(false);
    expect(accept(JSON.stringify({ scaffoldId: 'scaffold-3d-runner' }))).toBe(true);
  });

  it('degrades the prod 3D runner prompt onto a 3D runner, not 2D KAPLAY', async () => {
    // Prod 2026-09-27: "router returned unknown scaffoldId: undefined" then
    // the keyword fallback picked scaffold-game for this exact prompt.
    mocks.glueChat.mockRejectedValue(new Error('router returned unknown scaffoldId: undefined'));

    const out = await routeScaffold('A 3D space runner game where you dodge asteroids');

    expect(out).toMatchObject({ scaffoldId: 'scaffold-3d-runner', source: 'fallback' });
  });

  it.each([
    ['a 3D racing game with traffic', 'scaffold-3d-drive'],
    ['a first-person shooter in a warehouse', 'scaffold-3d-fps'],
    ['3D asteroid dodging in a starfighter', 'scaffold-3d-space'],
    ['a minecraft style voxel game in 3D', 'scaffold-3d-voxel'],
    ['a 3D collect the coins game', 'scaffold-3d-arena'],
    ['a space invaders game', 'scaffold-game'],
    ['a 3D product viewer for my store website', 'scaffold-vanilla'],
  ])('degraded fallback routes %j to %s', async (prompt, expected) => {
    mocks.isGlueAvailable.mockReturnValue(false);
    const out = await routeScaffold(prompt);
    expect(out.scaffoldId).toBe(expected);
    expect(SCAFFOLD_CATALOG.some((entry) => entry.id === out.scaffoldId)).toBe(true);
  });

  it('falls back on unparseable output rather than throwing', async () => {
    mocks.glueChat.mockResolvedValue({ content: 'I think you should use React!' });

    const out = await routeScaffold('build me a dashboard');

    expect(out.source).toBe('fallback');
    expect(out.scaffoldId).toBe('scaffold-vanilla');
  });

  it('degrades instead of throwing when the provider is down', async () => {
    mocks.glueChat.mockRejectedValue(new Error('502 upstream'));

    const out = await routeScaffold('a platformer game');

    expect(out.source).toBe('fallback');
    expect(out.scaffoldId).toBe('scaffold-game');
    expect(out.reason).toContain('502 upstream');
  });

  it('reuses a degraded decision instead of repeating the same slow failure', async () => {
    mocks.glueChat.mockRejectedValue(new Error('empty router response'));

    const prompt = 'build a polished platformer game';
    const first = await routeScaffold(prompt);
    const second = await routeScaffold(prompt);

    expect(first).toEqual(second);
    expect(first).toMatchObject({ scaffoldId: 'scaffold-game', source: 'fallback' });
    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
  });

  it('degrades when no routing model is configured at all', async () => {
    mocks.isGlueAvailable.mockReturnValue(false);

    const out = await routeScaffold('a snake game');
    const repeated = await routeScaffold('a snake game');

    expect(out.source).toBe('fallback');
    expect(repeated).toEqual(out);
    expect(mocks.glueChat).not.toHaveBeenCalled();
  });

  it('does not send a page-shaped prompt to a game scaffold while degraded', async () => {
    mocks.isGlueAvailable.mockReturnValue(false);

    const out = await routeScaffold('a landing page for my game studio');

    expect(out.scaffoldId).toBe('scaffold-vanilla');
  });
});

describe('routeScaffold — pins and caching', () => {
  it('honors an explicit React and TypeScript request before consulting the model', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'interactive tracker', confidence: 0.8 }));
    const out = await routeScaffold(
      'Build Shelf Signal. Use React and TypeScript. Include an inline Add Book form.',
    );

    expect(out).toEqual({
      scaffoldId: 'scaffold-react',
      reason: 'explicit framework requested by the user',
      source: 'policy',
      confidence: 1,
    });
    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Build this dashboard with Next.js', 'scaffold-next'],
    ['Build the site in vanilla JavaScript', 'scaffold-vanilla'],
  ])('pins affirmative framework language: %s', async (prompt, scaffoldId) => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'app', confidence: 0.8 }));
    expect(await routeScaffold(prompt)).toMatchObject({ scaffoldId, source: 'policy', confidence: 1 });
    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
  });

  it('honors an explicit versioned framework inside a natural Create brief', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'operations desk', confidence: 0.9 }));

    const out = await routeScaffold(
      'Build a polished React 19 and TypeScript neighborhood seed-library operations desk called Seed Commons.',
    );

    expect(out).toEqual({
      scaffoldId: 'scaffold-react',
      reason: 'explicit framework requested by the user',
      source: 'policy',
      confidence: 1,
    });
  });

  it('does not mistake framework comparisons or negations for an affirmative choice', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'comparison site', confidence: 1 }));

    expect((await routeScaffold('Build a guide comparing React vs Vue; do not use React.')).scaffoldId)
      .toBe('scaffold-vanilla');
    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
  });

  it('keeps an affirmative framework when a comma-separated exclusion list names others', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-next', reason: 'web app', confidence: 1 }));

    const out = await routeScaffold(
      'Build ToolShare Desk as a polished vanilla JavaScript and CSS web app with no React, Next, Vue, or external runtime assets.',
    );

    expect(out).toEqual({
      scaffoldId: 'scaffold-vanilla',
      reason: 'explicit framework requested by the user',
      source: 'policy',
      confidence: 1,
    });
  });

  it('does not treat any member of a negated framework list as an affirmative choice', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'dashboard', confidence: 1 }));

    expect(await routeScaffold(
      'Build a dashboard, but do not use React, Next.js, or Vue.',
    )).toMatchObject({ scaffoldId: 'scaffold-vanilla', source: 'llm' });
  });

  it('preserves a later affirmative choice after a separate negation', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-react', reason: 'dashboard', confidence: 1 }));

    expect(await routeScaffold('Avoid React and use Next.js 15.')).toMatchObject({
      scaffoldId: 'scaffold-next',
      source: 'policy',
      confidence: 1,
    });
  });

  it('keeps a playable game on a game scaffold even when React is named', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-game', reason: 'playable game', confidence: 1 }));

    const out = await routeScaffold('Build a playable arcade game using React for the menus.');

    expect(out.scaffoldId).toBe('scaffold-game');
    expect(out.source).toBe('llm');
  });

  it('never consults the model when the user pinned a scaffold', async () => {
    const out = await routeScaffold('a snake game', { pinnedScaffoldId: 'scaffold-react' });

    expect(out.scaffoldId).toBe('scaffold-react');
    expect(out.source).toBe('pin');
    expect(mocks.glueChat).not.toHaveBeenCalled();
  });

  it('ignores a pin that is not a real scaffold', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-game', reason: 'game', confidence: 1 }));

    const out = await routeScaffold('a snake game', { pinnedScaffoldId: 'scaffold-nonsense' });

    expect(out.scaffoldId).toBe('scaffold-game');
    expect(out.source).toBe('llm');
  });

  it('routes once per prompt even though three pipeline stages ask', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-3d-space', reason: 'space', confidence: 1 }));

    const p = 'a 3d space shooter';
    await routeScaffold(p);
    await routeScaffold(p);
    await routeScaffold(p);

    expect(mocks.glueChat).toHaveBeenCalledTimes(1);
  });

  it('treats a different Q&A history as a different routing question', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'app', confidence: 1 }));

    await routeScaffold('build a tracker');
    await routeScaffold('build a tracker', {
      qaHistory: [{ questionText: 'Which framework?', answer: 'React' }],
    });

    expect(mocks.glueChat).toHaveBeenCalledTimes(2);
  });
});

describe('routeGameScaffold — question-generation pre-resolution', () => {
  it('returns the id for a game so the framework question is suppressed', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-3d-physics', reason: 'physics', confidence: 1 }));

    expect(await routeGameScaffold('a wrecking ball game')).toBe('scaffold-3d-physics');
  });

  it('returns null for an app so its framework question survives', async () => {
    mocks.glueChat.mockResolvedValue(reply({ scaffoldId: 'scaffold-vanilla', reason: 'site', confidence: 1 }));

    expect(await routeGameScaffold('a SaaS dashboard')).toBeNull();
  });

  it('returns null while degraded rather than asserting a stack it did not pick', async () => {
    mocks.glueChat.mockRejectedValue(new Error('down'));

    expect(await routeGameScaffold('a platformer game')).toBeNull();
  });
});

describe('catalog integrity', () => {
  it('every entry declares both when to use and when not to', () => {
    for (const e of SCAFFOLD_CATALOG) {
      expect(e.use.length, `${e.id} use`).toBeGreaterThan(30);
      expect(e.avoid.length, `${e.id} avoid`).toBeGreaterThan(10);
      expect(['app', 'game']).toContain(e.kind);
      expect(['instant', 'bundled']).toContain(e.tier);
    }
  });

  it('has no duplicate ids', () => {
    const ids = SCAFFOLD_CATALOG.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('renders every scaffold into the prompt block', () => {
    const block = catalogPromptBlock();
    for (const e of SCAFFOLD_CATALOG) {
      expect(block).toContain(e.id);
      expect(block).toContain(e.use);
    }
  });

  it('classifies game scaffolds consistently', () => {
    expect(isGameScaffold('scaffold-3d-physics')).toBe(true);
    expect(isGameScaffold('scaffold-vanilla')).toBe(false);
    expect(isGameScaffold('nope')).toBe(false);
  });
});
