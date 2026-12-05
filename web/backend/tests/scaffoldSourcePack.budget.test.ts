/**
 * Source-pack budget integrity.
 *
 * The reference game in a scaffold is the few-shot example the model imitates —
 * it is the single highest-value thing in the prompt. A byte cap that drops it
 * inverts the entire point of inlining, and the failure is invisible: the build
 * still runs, the model just writes a worse game.
 *
 * That shipped. The old loop `continue`d past an oversized file, so a large
 * src/main.js was skipped while smaller, less important files after it were
 * still inlined — the model got stable infrastructure it must never edit and
 * not the example it was supposed to copy. Nothing failed; a log line was the
 * only trace.
 *
 * These assertions run against the REAL scaffolds on disk, so a scaffold whose
 * reference game grows past its budget fails CI instead of silently degrading.
 */
import { afterAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildScaffoldSourcePack,
  inspectScaffoldSourcePack,
  listConfiguredScaffolds,
} from '../agent/scaffoldSourcePack.js';
// @ts-expect-error JS module imported into TS test
import { resolveScaffoldRoots, stageScaffold } from '../agent/scaffoldManifest.js';
import { SCAFFOLD_CATALOG } from '../services/scaffoldCatalog.js';

const configured = listConfiguredScaffolds()
  .filter((id: string) => fs.existsSync(resolveScaffoldRoots(id).scaffoldRoot));

/**
 * The tree a project created from `id` starts with. A preset id is staged
 * (base + presets/<name>/ overlay) because the source pack reads the
 * project root, and its reference game lives in the overlay.
 */
async function projectRootFor(id: string): Promise<{ root: string; staged: boolean }> {
  const { scaffoldRoot, presetRoot } = resolveScaffoldRoots(id);
  if (!presetRoot) return { root: scaffoldRoot, staged: false };
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), `${id}-pack-`));
  return { root: await stageScaffold(id, dir), staged: true };
}

/** The file a scaffold's model is meant to rewrite, if it has one. */
function referenceGame(root: string): string | null {
  for (const rel of ['src/main.js', 'src/game.js']) {
    if (fs.existsSync(path.join(root, rel))) return rel;
  }
  return null;
}

describe('scaffold source packs', async () => {
  it('finds scaffolds to check', () => {
    expect(configured.length).toBeGreaterThan(5);
  });

  const roots = new Map<string, { root: string; staged: boolean }>();
  for (const id of configured) roots.set(id, await projectRootFor(id));
  afterAll(async () => {
    for (const { root, staged } of roots.values()) {
      if (staged) await fs.promises.rm(root, { recursive: true, force: true });
    }
  });

  for (const id of configured) {
    const { root } = roots.get(id)!;
    describe(id, () => {
      it('inlines the reference game', async () => {
        const ref = referenceGame(root);
        if (!ref) return; // app scaffolds have no reference game
        const pack = await buildScaffoldSourcePack(root, id);
        expect(pack, `${id} produced no source pack`).toBeTruthy();
        expect(pack, `${id}: ${ref} is missing from the source pack`)
          .toContain(`<file path="${ref}">`);
        // Not just the filename in a header — the actual body.
        const body = fs.readFileSync(path.join(root, ref), 'utf8');
        const marker = body.split('\n').find((l) => l.trim().length > 40) || '';
        expect(pack, `${id}: ${ref} header present but body dropped`).toContain(marker.trim());
      });

      it('keeps every required file inside its byte cap', async () => {
        // If required content alone blows the cap the pack is still correct —
        // required files are never dropped — but the budget is wrong and the
        // optional ones are all being silently discarded. Fail here rather
        // than leave it in a log.
        const budget = await inspectScaffoldSourcePack(root, id);
        expect(budget).toBeTruthy();
        expect(
          budget!.withinBudget,
          `${id}: required files are ${budget!.requiredBytes}B but the cap is ${budget!.cap}B — raise the cap or move a file to optional`,
        ).toBe(true);
      });

      it('never inlines the vendored engine', async () => {
        // A ~200 KB engine bundle would evict everything useful. The agent
        // programs against the API the reference game demonstrates.
        // A ~200 KB bundle would evict everything useful. Match the inlined
        // FILE SECTION, not the string — index.html legitimately references
        // the vendor path in a script tag / import map.
        const pack = (await buildScaffoldSourcePack(root, id)) || '';
        expect(pack).not.toMatch(/<file path="vendor\//);
      });
    });
  }

  it('checks every scaffold the router can pick', () => {
    // A catalog scaffold with no pack config would skip the cap check above.
    const missing = SCAFFOLD_CATALOG.map((entry: { id: string }) => entry.id)
      .filter((id: string) => !configured.includes(id));
    expect(missing).toEqual([]);
  });

  it('stays within a sane total prompt budget', async () => {
    // A pack is prepended to every build turn for this scaffold. Runaway growth
    // here is a silent cost on every single request.
    for (const id of configured) {
      const pack = (await buildScaffoldSourcePack(roots.get(id)!.root, id)) || '';
      expect(pack.length, `${id} source pack is oversized`).toBeLessThan(40_000);
    }
  });
});
