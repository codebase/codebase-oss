/**
 * RULES.md (invariants) reaches every model; `.codebase/CONVENTIONS.md` (how
 * code is written here) reaches only the in-house model tier, and the
 * Governor summary says which happened so the two can be compared later.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// @ts-expect-error JS module imported into TS test
import { CONVENTIONS_MAX_BYTES, buildSystemPrompt, buildSystemPromptWithMeta, resetInstructionHash } from '../agent/systemPrompt.js';
// @ts-expect-error JS module imported into TS test
import { knownScaffoldIds, stageScaffold } from '../agent/scaffoldManifest.js';
// @ts-expect-error JS module imported into TS test
import { allScaffolds, familyOf } from '../services/scaffoldRegistry.js';
// @ts-expect-error JS module imported into TS test
import { AUTO_MODELS } from '../services/autoModelRouter.js';
// @ts-expect-error JS module imported into TS test
import { getAllModels, isInHouseModel } from '../providers/registry.js';
// @ts-expect-error JS module imported into TS test
import { emitGovernorSummary } from '../agent/nativeStream/modelStreamRunner.js';

const PROMPT = 'Build a habit tracker with streaks.';
let vanilla: string;

beforeAll(async () => {
  vanilla = await stageScaffold('scaffold-vanilla', fs.mkdtempSync(path.join(os.tmpdir(), 'conventions-')));
}, 30_000);

afterAll(() => {
  resetInstructionHash(vanilla);
  fs.rmSync(vanilla, { recursive: true, force: true });
});

const build = (modelId: string | null) => buildSystemPromptWithMeta({
  projectRoot: vanilla, scaffoldId: 'scaffold-vanilla', backendToolsAvailable: false,
  userPrompt: PROMPT, originalPrompt: PROMPT, modelId,
});

describe('in-house tier', () => {
  it('is the Codebase providers, not the third-party ones', () => {
    expect(isInHouseModel(AUTO_MODELS.mid)).toBe(true);
    // The Qwen tier is env-gated (ENABLE_INHOUSE_QWEN); in-house exactly when registered.
    expect(isInHouseModel(AUTO_MODELS.fast)).toBe(getAllModels().some((m: { id: string }) => m.id === AUTO_MODELS.fast));
    expect(isInHouseModel(AUTO_MODELS.best)).toBe(false);
    expect(isInHouseModel('claude-haiku-4-5-20251001')).toBe(false);
    expect(isInHouseModel(null)).toBe(false);
    expect(isInHouseModel('no-such-model')).toBe(false);
  });
});

describe('conventions injection', () => {
  it('gives the in-house model the conventions after the rules, and says so', async () => {
    const { prompt, meta } = await build(AUTO_MODELS.mid);
    expect(meta).toEqual({ conventionsInjected: true, conventionsFile: '.codebase/CONVENTIONS.md' });
    const rules = prompt.indexOf('## Project Rules (User-Defined)');
    const conventions = prompt.indexOf('## Scaffold Conventions');
    expect(rules).toBeGreaterThan(-1);
    expect(conventions).toBeGreaterThan(rules);
    expect(prompt).toContain(fs.readFileSync(path.join(vanilla, '.codebase', 'CONVENTIONS.md'), 'utf8').trim());
  });

  it('gives a third-party or unknown model the rules only', async () => {
    for (const modelId of [AUTO_MODELS.best, null]) {
      const { prompt, meta } = await build(modelId);
      expect(meta.conventionsInjected).toBe(false);
      expect(prompt).toContain('## Project Rules (User-Defined)');
      expect(prompt).not.toContain('## Scaffold Conventions');
    }
    expect(await buildSystemPrompt({
      projectRoot: vanilla, scaffoldId: 'scaffold-vanilla', backendToolsAvailable: false, userPrompt: PROMPT, originalPrompt: PROMPT,
    })).not.toContain('## Scaffold Conventions');
  });

  it('every routable scaffold declares a conventions file that exists and fits the cap', () => {
    for (const entry of allScaffolds()) {
      if (familyOf(entry.id) === 'base') continue; // edited on another branch; invariants only for now
      const rel = entry.manifest.prompt?.conventions;
      expect(rel, `${entry.id} declares no prompt.conventions`).toBe('.codebase/CONVENTIONS.md');
      const abs = path.join(entry.scaffoldRoot, rel);
      expect(fs.existsSync(abs), `${entry.id}: ${rel} missing`).toBe(true);
      expect(fs.statSync(abs).size).toBeLessThanOrEqual(CONVENTIONS_MAX_BYTES);
      expect(fs.readFileSync(abs, 'utf8')).toMatch(/^# Conventions — scaffold-/);
    }
    expect([...knownScaffoldIds()].length).toBeGreaterThan(5);
  });
});

describe('Governor summary', () => {
  const summaryWith = (session: Record<string, unknown>) => {
    const sendAll = vi.fn();
    const log = { info: vi.fn(), warn: vi.fn() };
    const run: Record<string, unknown> = {};
    emitGovernorSummary({ governor: { summary: () => ({ totalNudges: 2 }) }, session, run, doneEvent: { reason: 'done' }, sendAll, log });
    return { run, sent: sendAll.mock.calls[0]?.[1], logged: log.info.mock.calls[0]?.[1] };
  };

  it('records whether the conventions were injected', () => {
    const on = summaryWith({ sessionId: 's1', promptConventionsInjected: true });
    expect(on.run.governorSummary).toMatchObject({ doneReason: 'done', totalNudges: 2, conventionsInjected: true });
    expect(on.sent).toMatchObject({ conventionsInjected: true });
    expect(on.logged).toMatchObject({ conventionsInjected: true });
    expect(summaryWith({ sessionId: 's2', promptConventionsInjected: false }).run.governorSummary).toMatchObject({ conventionsInjected: false });
  });

  it('is null for a session whose prompt predates the flag', () => {
    expect(summaryWith({ sessionId: 's3' }).run.governorSummary).toMatchObject({ conventionsInjected: null });
  });
});
