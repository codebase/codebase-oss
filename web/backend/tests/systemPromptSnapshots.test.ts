/**
 * Byte-level snapshots of what each scaffold puts in front of the model.
 *
 * The scaffold-as-data consolidation moves seven id-keyed tables (catalog,
 * orientation, digest config, project type, guard lists, model tiers, build
 * workflow) out of the engine and into each scaffold's manifest. None of
 * that is allowed to change a single byte the model sees. These snapshots
 * are taken before the first reader moved; every later commit must keep
 * them green or explain the diff in its body.
 *
 * Per routable id (plus the pin-only Base scaffold with one recipe) the
 * scaffold is staged exactly as a project receives it, and the first-build,
 * follow-up and in-house-tier system prompts are snapshotted with the static
 * BASE_INSTRUCTIONS prefix elided (it is scaffold-independent and already
 * covered elsewhere). The routing catalog text is snapshotted as well.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// @ts-expect-error JS module imported into TS test
import { buildSystemPrompt, getBaseInstructions, resetInstructionHash } from '../agent/systemPrompt.js';
// @ts-expect-error JS module imported into TS test
import { knownScaffoldIds, stageScaffold } from '../agent/scaffoldManifest.js';
// @ts-expect-error JS module imported into TS test
import { catalogPromptBlock } from '../services/scaffoldCatalog.js';
// @ts-expect-error JS module imported into TS test
import { isBaseScaffold } from '../services/scaffoldResolver.js';

const PROMPT = 'Build a small thing with two screens and a settings panel.';
/** buildSystemPrompt joins its sections with this separator. */
const SEP = '\n\n---\n\n';

let tmpRoot: string;
const staged = new Map<string, string>();

const ids: string[] = [...knownScaffoldIds()].sort();

beforeAll(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-snap-'));
  for (const id of ids) {
    const dir = path.join(tmpRoot, id);
    await stageScaffold(id, dir);
    staged.set(id, dir);
  }
}, 60_000);

afterAll(() => {
  for (const dir of staged.values()) resetInstructionHash(dir);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

/** Strip everything environment-specific so the snapshot is stable across machines. */
function normalize(prompt: string, projectRoot: string): string {
  return prompt
    .replace(getBaseInstructions(), '<BASE_INSTRUCTIONS>')
    .split(projectRoot).join('<projectRoot>')
    .replace(/^- Platform: .*$/m, '- Platform: <platform>')
    .replace(/^- Node\.js: .*$/m, '- Node.js: <node>')
    .replace(/^- Date: .*$/m, '- Date: <date>');
}

async function prompt(id: string, extra: Record<string, unknown> = {}): Promise<string> {
  const projectRoot = staged.get(id)!;
  const out: string = await buildSystemPrompt({
    projectRoot,
    scaffoldId: id,
    backendToolsAvailable: false,
    userPrompt: PROMPT,
    originalPrompt: PROMPT,
    ...(isBaseScaffold(id) ? { recipe: 'payments' } : {}),
    ...extra,
  });
  return normalize(out, projectRoot);
}

describe('system prompt per scaffold', () => {
  for (const id of ids) {
    it(`${id} first build`, async () => {
      expect(await prompt(id)).toMatchSnapshot();
    });
    it(`${id} follow-up (sections that differ from the first build)`, async () => {
      // A follow-up differs from a first build only in its turn-scope section;
      // snapshot just the sections that differ so the fixture stays readable.
      const first = new Set((await prompt(id)).split(SEP));
      const followUp = (await prompt(id, { isFollowUp: true })).split(SEP);
      expect(followUp.filter((section) => !first.has(section)).join(SEP)).toMatchSnapshot();
    });
    it(`${id} in-house model (sections only that tier gets)`, async () => {
      // RULES.md (invariants) is in every prompt above; the scaffold's
      // conventions ride along only for an in-house model. Snapshot just the
      // extra sections so the split stays visible per scaffold.
      const first = new Set((await prompt(id)).split(SEP));
      const inHouse = (await prompt(id, { modelId: 'd4f' })).split(SEP);
      expect(inHouse.filter((section) => !first.has(section)).join(SEP)).toMatchSnapshot();
    });
  }
});

describe('router catalog text', () => {
  it('is unchanged', () => {
    expect(catalogPromptBlock()).toMatchSnapshot();
  });
});
