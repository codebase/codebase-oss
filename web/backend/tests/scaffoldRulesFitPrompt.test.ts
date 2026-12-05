/**
 * The scaffolds' RULES.md / CONTEXT.md are the rulebook the model is held
 * to; the prompt must carry them whole. A 5 KB cap once truncated 8 of 13.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore — plain JS module
import { CONVENTIONS_MAX_BYTES, USER_CONTEXT_FILES } from '../agent/systemPrompt.js';

const SCAFFOLDS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scaffolding');
const roots = fs.readdirSync(SCAFFOLDS).filter((d) => d.startsWith('scaffold-') && fs.statSync(path.join(SCAFFOLDS, d)).isDirectory());
// A preset overlay (scaffold-3d/presets/<name>) ships its own DESIGN.md.
const dirs = roots.flatMap((d) => {
  const presets = path.join(SCAFFOLDS, d, 'presets');
  if (!fs.existsSync(presets)) return [d];
  return [d, ...fs.readdirSync(presets).map((p) => path.join(d, 'presets', p))];
});

describe('scaffold rulebooks fit the prompt', () => {
  it('finds scaffolds', () => { expect(dirs.length).toBeGreaterThan(5); });

  const files = [
    ...(USER_CONTEXT_FILES as Array<{ file: string; maxBytes: number }>),
    { file: '.codebase/CONVENTIONS.md', maxBytes: CONVENTIONS_MAX_BYTES },
  ];
  for (const { file, maxBytes } of files) {
    for (const dir of dirs) {
      const p = path.join(SCAFFOLDS, dir, file);
      if (!fs.existsSync(p)) continue;
      it(`${dir}/${file} is under the ${maxBytes}-byte cap`, () => {
        expect(fs.statSync(p).size, `${dir}/${file} would be truncated in the system prompt`).toBeLessThanOrEqual(maxBytes);
      });
    }
  }
});
