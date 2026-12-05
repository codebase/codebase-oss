/**
 * The source pack reads the live project, so on a follow-up build the
 * "reference game" is the user's own grown game. Prod 2026-09-27 logged
 * scaffold-game required files at 27826 B against its 22000 B cap as an
 * error on every such build. A grown project is expected; unbounded growth
 * is not — past a hard ceiling a required file becomes a read_file pointer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock('../lib/logger.js', () => ({ createLogger: () => logger }));

import { buildScaffoldSourcePack } from '../agent/scaffoldSourcePack.js';
// @ts-expect-error JS module imported into TS test
import { stageScaffold } from '../agent/scaffoldManifest.js';


let root: string;

function growGame(bytes: number) {
  const line = '  // player movement, spawning and scoring for the grown game\n';
  const body = `export function main() {\n${line.repeat(Math.ceil(bytes / line.length))}}\n`;
  fs.writeFileSync(path.join(root, 'src/game.js'), body);
}

beforeEach(async () => {
  vi.clearAllMocks();
  // Staged as a project receives it (kit files such as src/sfx.js copied in),
  // then the vendored engine dropped: the pack never inlines it.
  root = await stageScaffold('scaffold-game', await fs.promises.mkdtemp(path.join(os.tmpdir(), 'grown-game-')));
  await fs.promises.rm(path.join(root, 'vendor'), { recursive: true, force: true });
});

afterEach(async () => {
  await fs.promises.rm(root, { recursive: true, force: true });
});

describe('source pack for a project that outgrew its scaffold', () => {
  it('still inlines a game grown to the prod size, without an error log', async () => {
    growGame(26_000);
    const pack = await buildScaffoldSourcePack(root, 'scaffold-game');
    expect(pack).toContain('<file path="src/game.js">');
    expect(pack).not.toContain('outgrew the inline budget');
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('turns a required file past the hard ceiling into a read_file pointer', async () => {
    growGame(60_000);
    const pack = (await buildScaffoldSourcePack(root, 'scaffold-game')) || '';
    expect(pack).not.toContain('<file path="src/game.js">');
    expect(pack).toContain('- src/game.js (');
    expect(pack).toContain('read_file');
    // The smaller required helpers still fit and stay inlined.
    expect(pack).toContain('<file path="src/sfx.js">');
    expect(pack.length).toBeLessThan(40_000);
    expect(logger.error).not.toHaveBeenCalled();
  });
});
