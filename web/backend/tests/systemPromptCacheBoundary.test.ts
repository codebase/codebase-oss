import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// @ts-ignore - JS module without type declarations
import {
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY,
  SYSTEM_PROMPT_DYNAMIC_BOUNDARY_RX,
  SYSTEM_PROMPT_SCAFFOLD_BOUNDARY,
  SYSTEM_PROMPT_SCAFFOLD_BOUNDARY_RX,
  SYSTEM_PROMPT_ALL_BOUNDARIES_RX,
} from '../agent/prompts/system.js';
// @ts-ignore - JS module without type declarations
import {
  buildSystemPrompt,
  resetInstructionHash,
  getBaseInstructions,
} from '../agent/systemPrompt.js';
// @ts-ignore - JS module without type declarations
import { buildSystemBlocks } from '../agent/anthropicProvider.js';

/**
 * Q-X: Cache boundary marker — splits the system prompt into a static
 * cacheable prefix (BASE_INSTRUCTIONS) and a dynamic suffix so volatile
 * sections (memory, env, plan, Q&A, follow-up) don't bust the cache for
 * the stable prefix. Anthropic gets two cache_control blocks; non-Anthropic
 * providers strip the marker.
 */
describe('SYSTEM_PROMPT_DYNAMIC_BOUNDARY — sentinel constant', () => {
  it('is a non-empty string', () => {
    expect(typeof SYSTEM_PROMPT_DYNAMIC_BOUNDARY).toBe('string');
    expect(SYSTEM_PROMPT_DYNAMIC_BOUNDARY.length).toBeGreaterThan(0);
  });

  it('does not appear inside BASE_INSTRUCTIONS', () => {
    // If the marker ever appeared in legitimate content the splitter would
    // truncate the cacheable prefix. Belt-and-suspenders check.
    const base: string = getBaseInstructions();
    expect(base.includes(SYSTEM_PROMPT_DYNAMIC_BOUNDARY)).toBe(false);
  });

  it('the strip regex consumes surrounding `---` join separators', () => {
    const fragment = `BASE\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\nNEXT`;
    const stripped = fragment.replace(SYSTEM_PROMPT_DYNAMIC_BOUNDARY_RX, '\n\n---\n\n');
    expect(stripped).toBe('BASE\n\n---\n\nNEXT');
    expect(stripped.includes('<<<')).toBe(false);
  });
});

describe('buildSystemPrompt — boundary injection', () => {
  let tmpRoot: string;

  beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'polyvibe-cache-boundary-'));
  });

  afterAll(() => {
    resetInstructionHash(tmpRoot);
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
  });

  it('injects the boundary exactly once, after BASE_INSTRUCTIONS', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
    });

    // Marker must be present and unique.
    const occurrences = prompt.split(SYSTEM_PROMPT_DYNAMIC_BOUNDARY).length - 1;
    expect(occurrences).toBe(1);

    // Marker must come after BASE_INSTRUCTIONS — the static prefix the
    // composer guarantees is byte-stable across builds.
    const base: string = getBaseInstructions();
    const baseIdx = prompt.indexOf(base);
    const markerIdx = prompt.indexOf(SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
    expect(baseIdx).toBe(0);
    expect(markerIdx).toBeGreaterThan(baseIdx + base.length);
  });

  it('static prefix matches BASE_INSTRUCTIONS byte-for-byte', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
    });

    const markerIdx = prompt.indexOf(SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
    // Strip the trailing `\n\n---\n\n` join separator to recover the raw
    // static prefix.
    const staticPrefix = prompt
      .slice(0, markerIdx)
      .replace(/\s*-{3,}\s*$/, '')
      .trimEnd();

    expect(staticPrefix).toBe(getBaseInstructions());
  });

  it('dynamic suffix contains environment context (proves something appended)', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      backendToolsAvailable: false,
    });

    const markerIdx = prompt.indexOf(SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
    const dynamicSuffix = prompt.slice(markerIdx + SYSTEM_PROMPT_DYNAMIC_BOUNDARY.length);

    expect(dynamicSuffix).toContain('## Environment');
    expect(dynamicSuffix).toContain('Working directory:');
  });

  it('bounds initial KAPLAY game scope before optional polish', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-game',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('Bounded first build');
    expect(prompt).toContain('under roughly 800 lines');
    expect(prompt).toContain('run `npm run codebase:check` once, fix only what it names, and finish');
    expect(prompt).toContain('fit and remain readable at 375×844');
    expect(prompt).toContain('Never let adjacent canvas text overlap');
    expect(prompt).toContain('reserve separate vertical bands for the title, animated art, start prompt, and controls');
    expect(prompt).toContain('`k.center().add(0, y)` treats `y` as an offset from the center');
    expect(prompt).toContain("Keep every text object's full rendered bounds inside");
    expect(prompt).toContain('must include `k.scale(1)`');
    expect(prompt).toContain('Use `obj.scaleTo(number)` or `obj.scaleBy(number)`');
    expect(prompt).toContain('whose `.angle` is read or animated must include `k.rotate(0)`');
    expect(prompt).toContain('never put `k.hidden = true` inside a component array');
    expect(prompt).toContain('using `k.lifespan(..., { fade: ... })` must include `k.opacity(1)`');
    expect(prompt).toContain('`k.lerp(current, target, t)`');
    expect(prompt).toContain('`obj.hidden = true`');
    expect(prompt).toContain('no reactive `obj.visible` property');
    expect(prompt).toContain('Skip the general plan/task workflow for the first game build');
    expect(prompt).toContain('then make `src/game.js` your next tool call');
  });

  it('requires a real mobile layout for dense vanilla dashboards', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-vanilla',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('Dense dashboards need deliberate 768px tablet and 375px mobile layouts');
    expect(prompt).toContain('stacked cards/rows');
    expect(prompt).toContain('Never keep desktop `min-width` values or use page-level horizontal scrolling');
    expect(prompt).toContain('Every primary navigation link and action must remain visibly reachable');
    expect(prompt).toContain('responsive declarations win the cascade');
  });

  it('keeps vanilla identity, routes, and navigation in one app configuration', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-vanilla',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('`src/main.js` owns one `appConfig.pages` array');
    expect(prompt).toContain('desktop and mobile navigation stay synchronized');
    expect(prompt).toContain('set `nav: false` and read `ctx.params.id`');
    expect(prompt).toContain('placeholder routes never appear in primary navigation');
    expect(prompt).toContain('build supporting modules in whatever dependency-safe order keeps the live preview usable');
    expect(prompt).toContain("Keep the `'/'` route wired to it");
    expect(prompt).toContain('do not bypass the scaffold root by rendering the app directly from `src/main.js`');
    expect(prompt).toContain('do not rebuild a second static navigation in `index.html`');
    expect(prompt).toContain('An unused `persist()` helper does not persist anything');
    expect(prompt).toContain('verify a non-default record after reload');
    expect(prompt).not.toContain('your **first source edit**');
    expect(prompt).not.toContain("or explicitly change the `'/'` route in `src/main.js` to your new page");
  });

  it('coordinates Next dashboard sidebars with tablet and mobile content width', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-next',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('768px tablet and 375px mobile widths');
    expect(prompt).toContain('Coordinate sidebar offsets with the remaining content width');
    expect(prompt).toContain('`min-w-0 w-full max-w-full`');
    expect(prompt).toContain('Do not use page-level horizontal scrolling');
    expect(prompt).toContain('filter tabs, severity tabs');
    expect(prompt).toContain('closed off-canvas drawer');
    expect(prompt).toContain('never increases document scroll width');
  });

  it('requires date-only values to be parsed deterministically before Next hydration', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-next',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('Parse date-only strings in UTC too');
    expect(prompt).toContain('T00:00:00Z');
    expect(prompt).toContain('local-midnight parse');
  });

  it('keeps localStorage-backed Next state deterministic through hydration', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-next',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('render the same deterministic default on the server and first client frame');
    expect(prompt).toContain('Read saved records after mount');
    expect(prompt).toContain('block writes until that initial read finishes');
    expect(prompt).toContain('never read `window.localStorage` during render or in a lazy state initializer');
    expect(prompt).toContain('must never overwrite saved data before the read completes');
    expect(prompt).toContain('Persist each localStorage-backed mutation at the mutation boundary');
    expect(prompt).toContain('an immediate `router.push(...)` can unmount that effect before it commits');
  });

  it('requires React mobile navigation and action groups to stay inside the viewport', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-react',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('header navigation, CTA groups, filter tabs');
    expect(prompt).toContain('collapse into a menu, wrap, or stack without clipping');
    expect(prompt).toContain('Every primary link and action must remain visibly reachable');
    expect(prompt).toContain('responsive declarations win the cascade');
    expect(prompt).toContain('closed off-canvas drawer');
    expect(prompt).toContain('never increases document scroll width');
    expect(prompt).toContain('**No router is installed.**');
    expect(prompt).toContain('use `HashRouter`, not an unconfigured `BrowserRouter`');
  });

  it('requires Next forms to work under the preview namespace', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-next',
      backendToolsAvailable: false,
    });

    expect(prompt).toContain('Every visible form and search control must work in the preview');
    expect(prompt).toContain('Any file that renders an `onClick`, `onSubmit`, `onChange`');
    expect(prompt).toContain('app/api/**/route.ts');
    expect(prompt).toContain('use local client state instead of calling a missing endpoint');
  });
});

describe('buildSystemBlocks — Anthropic cache_control split', () => {
  it('emits two ephemeral blocks when boundary is present and cache enabled', () => {
    const system = `STATIC_PART\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\nDYNAMIC_PART`;
    const blocks = buildSystemBlocks(system, true);

    expect(Array.isArray(blocks)).toBe(true);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      type: 'text',
      text: 'STATIC_PART',
      cache_control: { type: 'ephemeral' },
    });
    expect(blocks[1]).toMatchObject({
      type: 'text',
      text: 'DYNAMIC_PART',
      cache_control: { type: 'ephemeral' },
    });
  });

  it('falls back to a single ephemeral block when boundary absent', () => {
    const blocks = buildSystemBlocks('plain legacy prompt', true);
    expect(Array.isArray(blocks)).toBe(true);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      type: 'text',
      text: 'plain legacy prompt',
      cache_control: { type: 'ephemeral' },
    });
  });

  it('returns plain string when cache disabled and no boundary', () => {
    const result = buildSystemBlocks('plain legacy prompt', false);
    expect(result).toBe('plain legacy prompt');
  });

  it('returns plain string with marker stripped when cache disabled', () => {
    const system = `STATIC\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\nDYNAMIC`;
    const result = buildSystemBlocks(system, false);
    expect(result).toBe('STATIC\n\n---\n\nDYNAMIC');
    expect(result).not.toContain('<<<');
  });

  it('drops empty halves rather than emitting empty blocks', () => {
    // Static-only (dynamic side empty) — possible if a caller injects the
    // marker without appending anything after it.
    const staticOnly = `STATIC_PART\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}`;
    const blocks = buildSystemBlocks(staticOnly, true);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe('STATIC_PART');

    // Dynamic-only (static side empty) — symmetric edge case.
    const dynOnly = `${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\nDYNAMIC_PART`;
    const blocks2 = buildSystemBlocks(dynOnly, true);
    expect(blocks2).toHaveLength(1);
    expect(blocks2[0].text).toBe('DYNAMIC_PART');
  });

  it('preserves the exact static prefix produced by buildSystemPrompt', async () => {
    // End-to-end: feed buildSystemPrompt's output through buildSystemBlocks
    // and confirm the cacheable block contains BASE_INSTRUCTIONS verbatim.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'polyvibe-cache-e2e-'));
    try {
      const system: string = await buildSystemPrompt({
        projectRoot: tmp,
        backendToolsAvailable: false,
      });
      const blocks = buildSystemBlocks(system, true);

      expect(Array.isArray(blocks)).toBe(true);
      expect(blocks.length).toBeGreaterThanOrEqual(2);
      expect(blocks[0].cache_control).toEqual({ type: 'ephemeral' });
      expect(blocks[0].text).toBe(getBaseInstructions());
    } finally {
      resetInstructionHash(tmp);
      try {
        fs.rmSync(tmp, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('returns the input unchanged when system is falsy', () => {
    expect(buildSystemBlocks('', true)).toBe('');
    expect(buildSystemBlocks(null as any, true)).toBe(null);
    expect(buildSystemBlocks(undefined as any, true)).toBe(undefined);
  });
});

/**
 * Phase 0 of scaffold-source inlining adds a second cache breakpoint —
 * SYSTEM_PROMPT_SCAFFOLD_BOUNDARY — so the per-scaffold inlined source
 * sits in its own cache block, distinct from BASE_INSTRUCTIONS (shared
 * across all scaffolds) and from the per-build dynamic suffix.
 */
describe('SYSTEM_PROMPT_SCAFFOLD_BOUNDARY — second-tier sentinel', () => {
  it('is a non-empty string distinct from the cache boundary', () => {
    expect(typeof SYSTEM_PROMPT_SCAFFOLD_BOUNDARY).toBe('string');
    expect(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY.length).toBeGreaterThan(0);
    expect(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY).not.toBe(SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
  });

  it('does not appear inside BASE_INSTRUCTIONS', () => {
    const base: string = getBaseInstructions();
    expect(base.includes(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY)).toBe(false);
  });

  it('scaffold-boundary regex consumes surrounding `---` separators', () => {
    const fragment = `BASE\n\n---\n\n${SYSTEM_PROMPT_SCAFFOLD_BOUNDARY}\n\n---\n\nNEXT`;
    const stripped = fragment.replace(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY_RX, '\n\n---\n\n');
    expect(stripped).toBe('BASE\n\n---\n\nNEXT');
  });

  it('combined regex strips both sentinels in a single pass', () => {
    const sample =
      `BASE\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\n` +
      `SCAFFOLD\n\n---\n\n${SYSTEM_PROMPT_SCAFFOLD_BOUNDARY}\n\n---\n\nDYNAMIC`;
    const stripped = sample.replace(SYSTEM_PROMPT_ALL_BOUNDARIES_RX, '\n\n---\n\n');
    expect(stripped).toBe('BASE\n\n---\n\nSCAFFOLD\n\n---\n\nDYNAMIC');
    expect(stripped).not.toContain('<<<');
  });
});

describe('buildSystemPrompt — scaffold source pack integration (E2E)', () => {
  let tmpRoot: string;

  beforeAll(async () => {
    // Build a minimal "cloned scaffold-next" project: a manifest plus
    // the two smallest files from the source-pack list so the pack has
    // something to inline. We don't copy the whole scaffold — just enough
    // to exercise the wiring.
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'polyvibe-scaffold-pack-'));
    fs.mkdirSync(path.join(tmpRoot, '.codebase'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, '.codebase', 'scaffold-manifest.json'),
      JSON.stringify({
        scaffoldId: 'scaffold-next',
        framework: 'nextjs-app-router',
        version: '1.0.0',
        previewMode: 'proxy',
        previewCommand: 'npm run dev',
        previewCwd: '.',
        previewReadyPath: '/',
        previewPortEnv: 'PORT',
        checkCommand: 'npm run codebase:check',
        entryFiles: ['package.json'],
        editableFiles: ['app/page.tsx'],
        guardedFiles: [],
        smokeTest: { command: 'npm run build', expectedExitCode: 0, expectedDistCount: null },
      }),
    );
    fs.writeFileSync(
      path.join(tmpRoot, 'package.json'),
      JSON.stringify({
        name: 'scaffold-next-test',
        version: '0.1.0',
        description: 'should be stripped by trim',
        keywords: ['stripped'],
        scripts: { build: 'next build', dev: 'next dev' },
        dependencies: { next: '^15.0.0' },
      }, null, 2),
    );
    fs.mkdirSync(path.join(tmpRoot, 'app'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpRoot, 'app', 'layout.tsx'),
      `export default function L({ children }) { return <html><body>{children}</body></html>; }\n`,
    );
  });

  afterAll(() => {
    resetInstructionHash(tmpRoot);
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
  });

  it('emits both boundaries in the right order with source pack between', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-next',
      backendToolsAvailable: false,
    });

    const cacheIdx = prompt.indexOf(SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
    const scaffoldIdx = prompt.indexOf(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY);

    expect(cacheIdx).toBeGreaterThan(0);
    expect(scaffoldIdx).toBeGreaterThan(cacheIdx);

    const occurrences = prompt.split(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY).length - 1;
    expect(occurrences).toBe(1);
  });

  it('inlines scaffold source files between the two boundaries', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-next',
      backendToolsAvailable: false,
    });

    const cacheIdx = prompt.indexOf(SYSTEM_PROMPT_DYNAMIC_BOUNDARY);
    const scaffoldIdx = prompt.indexOf(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY);
    const middleBlock = prompt.slice(cacheIdx, scaffoldIdx);

    expect(middleBlock).toContain('## Scaffold Digest: scaffold-next');
    expect(middleBlock).toContain('<file path="package.json">');
    expect(middleBlock).toContain('<file path="app/layout.tsx">');
    // package.json trimming dropped the description/keywords keys
    expect(middleBlock).not.toContain('should be stripped by trim');
    expect(middleBlock).not.toContain('"keywords"');
  });

  it('three-block split survives end-to-end through buildSystemBlocks', async () => {
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-next',
      backendToolsAvailable: false,
    });
    const blocks = buildSystemBlocks(prompt, true);

    expect(Array.isArray(blocks)).toBe(true);
    expect(blocks.length).toBe(3);
    expect(blocks[0].text).toBe(getBaseInstructions());
    expect(blocks[1].text).toContain('## Scaffold Digest: scaffold-next');
    expect(blocks[2].text).toContain('## Environment');
  });

  it('bare project still gets a third block from UNIVERSAL_PROTECTED paths', async () => {
    // Even with no manifest and no scaffoldId, protectedPathGuard returns a
    // baseline UNIVERSAL_PROTECTED set (package.json, tsconfig*.json, .git,
    // AGENTS.md, etc.). That populates block[1] so we still emit the
    // boundary. This is intentional: protected paths ARE per-scaffold
    // content (cacheable across all builds of the same project shape).
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'polyvibe-bare-'));
    try {
      const prompt: string = await buildSystemPrompt({
        projectRoot: bare,
        backendToolsAvailable: false,
      });
      const blocks = buildSystemBlocks(prompt, true);
      expect(blocks.length).toBe(3);
      expect(blocks[1].text).toContain('## Protected Scaffold Files');
      expect(blocks[1].text).not.toContain('## Scaffold Facts');
      expect(blocks[1].text).not.toContain('## Scaffold Digest:');
    } finally {
      resetInstructionHash(bare);
      try {
        fs.rmSync(bare, { recursive: true, force: true });
      } catch {
        /* best-effort cleanup */
      }
    }
  });

  it('still emits boundary for unknown scaffoldId when project has a manifest', async () => {
    // The manifest at .codebase/scaffold-manifest.json is read regardless of
    // the scaffoldId argument — it carries its own scaffoldId. So even when
    // the caller passes a bogus id, the manifest summary still populates
    // block[1] and the SCAFFOLD_BOUNDARY is correctly emitted. The unknown
    // scaffoldId only skips the SCAFFOLD_ORIENTATION prose and source pack.
    const prompt: string = await buildSystemPrompt({
      projectRoot: tmpRoot,
      scaffoldId: 'scaffold-bogus-does-not-exist',
      backendToolsAvailable: false,
    });
    expect(prompt.includes(SYSTEM_PROMPT_SCAFFOLD_BOUNDARY)).toBe(true);
    const blocks = buildSystemBlocks(prompt, true);
    expect(blocks.length).toBe(3);
    expect(blocks[1].text).toContain('## Scaffold Facts');
    expect(blocks[1].text).not.toContain('## Scaffold Digest:');
  });
});

describe('buildSystemBlocks — three-block split with scaffold boundary', () => {
  it('emits three ephemeral blocks when both sentinels are present', () => {
    const system =
      `STATIC_PART\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\n` +
      `SCAFFOLD_PART\n\n---\n\n${SYSTEM_PROMPT_SCAFFOLD_BOUNDARY}\n\n---\n\nDYNAMIC_PART`;
    const blocks = buildSystemBlocks(system, true);

    expect(Array.isArray(blocks)).toBe(true);
    expect(blocks).toHaveLength(3);
    expect(blocks[0]).toMatchObject({
      type: 'text',
      text: 'STATIC_PART',
      cache_control: { type: 'ephemeral' },
    });
    expect(blocks[1]).toMatchObject({
      type: 'text',
      text: 'SCAFFOLD_PART',
      cache_control: { type: 'ephemeral' },
    });
    expect(blocks[2]).toMatchObject({
      type: 'text',
      text: 'DYNAMIC_PART',
      cache_control: { type: 'ephemeral' },
    });
  });

  it('emits two blocks when scaffold boundary missing (legacy path)', () => {
    const system = `STATIC_PART\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\nDYNAMIC_PART`;
    const blocks = buildSystemBlocks(system, true);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toBe('STATIC_PART');
    expect(blocks[1].text).toBe('DYNAMIC_PART');
  });

  it('drops empty scaffold middle block', () => {
    // CACHE_BOUNDARY immediately followed by SCAFFOLD_BOUNDARY → empty scaffold half.
    const system =
      `STATIC\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\n` +
      `${SYSTEM_PROMPT_SCAFFOLD_BOUNDARY}\n\n---\n\nDYNAMIC`;
    const blocks = buildSystemBlocks(system, true);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toBe('STATIC');
    expect(blocks[1].text).toBe('DYNAMIC');
  });

  it('drops empty dynamic tail when scaffold boundary trails the content', () => {
    const system =
      `STATIC\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\n` +
      `SCAFFOLD_PART\n\n---\n\n${SYSTEM_PROMPT_SCAFFOLD_BOUNDARY}`;
    const blocks = buildSystemBlocks(system, true);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].text).toBe('STATIC');
    expect(blocks[1].text).toBe('SCAFFOLD_PART');
  });

  it('flattens to single string with markers stripped when cache disabled', () => {
    const system =
      `STATIC\n\n---\n\n${SYSTEM_PROMPT_DYNAMIC_BOUNDARY}\n\n---\n\n` +
      `SCAFFOLD\n\n---\n\n${SYSTEM_PROMPT_SCAFFOLD_BOUNDARY}\n\n---\n\nDYNAMIC`;
    const result = buildSystemBlocks(system, false);
    expect(result).toBe('STATIC\n\n---\n\nSCAFFOLD\n\n---\n\nDYNAMIC');
    expect(result).not.toContain('<<<');
  });
});
