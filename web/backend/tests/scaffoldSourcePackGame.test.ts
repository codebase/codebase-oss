import { describe, expect, it } from 'vitest';
import path from 'path';

// @ts-expect-error — plain JS module
import { buildScaffoldSourcePack } from '../agent/scaffoldSourcePack.js';

describe('game scaffold source pack', () => {
  it('includes the KAPLAY incident catalog alongside the reference game', async () => {
    const scaffoldRoot = path.resolve(process.cwd(), '../scaffolding/scaffold-game');
    const pack = await buildScaffoldSourcePack(scaffoldRoot, 'scaffold-game');

    expect(pack).toContain('RULES.md');
    expect(pack).toContain('Do NOT pass `shape: new k.Circle(...)` to `k.area()`');
    expect(pack).toContain('src/game.js');
  });
});
