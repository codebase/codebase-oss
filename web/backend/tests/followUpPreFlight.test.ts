/**
 * The follow-up pre-flight inlines the files a request is about, not the
 * first 60 KB of the project in directory order. Measured on the real
 * vanilla scaffold (25 files) plus a habit-tracker's eight app files, the
 * shape of project d3787fb5, for the follow-up "Add a dark mode toggle in the
 * header"; the before/after sizes are printed by the measurement test.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import {
  FOLLOW_UP_PREFLIGHT_MAX_BYTES,
  formatFollowUpPreFlightBlock,
  requestKeywords,
  selectFollowUpPreFlightFiles,
  // @ts-expect-error — plain JS module
} from '../ws/followUpPreFlight.js';

// @ts-expect-error — plain JS module
import { stageScaffold } from '../agent/scaffoldManifest.js';

/**
 * The vanilla scaffold as a project receives it (the check runner copied
 * in; the preview inspector is served by the host), staged once for the suite.
 */
const SCAFFOLD_DIR = await stageScaffold(
  'scaffold-vanilla',
  await fs.mkdtemp(path.join(os.tmpdir(), 'scaffold-vanilla-preflight-')),
);
afterAll(async () => {
  await fs.rm(SCAFFOLD_DIR, { recursive: true, force: true });
});
const SYSTEM_FILES = new Set(['AGENTS.md', 'plan.md', '.codebase-metadata.json', '.phrase', '.git', 'node_modules', 'dist', 'build', '.next', 'out']);

type ProjectFile = { path: string; content: string };

/** The same walk ws/handler.js does (dotfiles and system files skipped), sorted for determinism. */
async function walkProject(dir: string): Promise<ProjectFile[]> {
  const out: ProjectFile[] = [];
  const visit = async (rel: string) => {
    const entries = await fs.readdir(rel ? path.join(dir, rel) : dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SYSTEM_FILES.has(entry.name)) continue;
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(next);
      else if (entry.isFile()) out.push({ path: next, content: await fs.readFile(path.join(dir, next), 'utf-8') });
    }
  };
  await visit('');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** A habit tracker's own files, sized like a generated app's. */
function habitTrackerFiles(): ProjectFile[] {
  const body = (lines: number, seed: string) => Array.from({ length: lines }, (_, i) => `  // ${seed} line ${i}: const v${i} = compute(${i});`).join('\n');
  return [
    { path: 'src/habits-store.js', content: `// @ts-check\nimport { createStore } from './store.js';\nexport const habits = createStore({ items: [], streaks: {} });\n${body(60, 'habits store')}\n` },
    { path: 'src/streaks.js', content: `// @ts-check\nexport function streakFor(history) {\n${body(50, 'streak math')}\n}\n` },
    { path: 'src/weekly-chart.js', content: `// @ts-check\nexport function renderWeeklyChart(container, data) {\n${body(80, 'svg bars')}\n}\n` },
    { path: 'src/pages/habits.js', content: `// @ts-check\nimport { habits } from '../habits-store.js';\nexport default function render(container) {\n  habits.subscribe(draw);\n  const openCreator = () => {};\n${body(90, 'habit list')}\n}\n` },
    { path: 'src/pages/stats.js', content: `// @ts-check\nimport { renderWeeklyChart } from '../weekly-chart.js';\nexport default function render(container) {\n${body(60, 'stats page')}\n}\n` },
    { path: 'src/pages/settings.js', content: `// @ts-check\nexport default function render(container) {\n${body(40, 'settings')}\n}\n` },
    { path: 'src/components/habit-card.js', content: `// @ts-check\nexport function habitCard(habit) {\n${body(45, 'card')}\n}\n` },
    { path: 'src/dates.js', content: `// @ts-check\nexport function todayKey() {\n${body(30, 'dates')}\n}\n` },
  ];
}

/** What loadFollowUpPreFlightBlock did before: files in walk order until the budget ran out. */
function legacyPreFlightBlock(files: ProjectFile[], maxBytes = FOLLOW_UP_PREFLIGHT_MAX_BYTES) {
  const sections: string[] = [];
  let total = 0;
  for (const file of files) {
    if (total + file.content.length > maxBytes) {
      const remaining = maxBytes - total;
      if (remaining > 200) sections.push(`### ${file.path}\n\`\`\`\n${file.content.slice(0, remaining)}\n... (truncated)\n\`\`\``);
      break;
    }
    sections.push(`### ${file.path}\n\`\`\`\n${file.content}\n\`\`\``);
    total += file.content.length;
  }
  return `\n## Current project files\n${sections.join('\n\n')}\n`;
}

async function habitTrackerProject() {
  const scaffold = await walkProject(SCAFFOLD_DIR);
  const app = habitTrackerFiles();
  return [...scaffold, ...app].sort((a, b) => a.path.localeCompare(b.path));
}

describe('request keywords', () => {
  it('keeps the content words of the request with crude singulars', () => {
    expect(requestKeywords('Add a dark mode toggle in the header')).toEqual(
      expect.arrayContaining(['dark', 'mode', 'toggle', 'header']),
    );
    expect(requestKeywords('Add a dark mode toggle in the header')).not.toContain('add');
    expect(requestKeywords('show habits and categories')).toEqual(
      expect.arrayContaining(['habits', 'habit', 'categories', 'category']),
    );
  });
});

describe('follow-up pre-flight selection', () => {
  it('inlines the entry files and the files the request names before anything else', async () => {
    const files = await habitTrackerProject();
    const selection = selectFollowUpPreFlightFiles({ files, prompt: 'Add a dark mode toggle in the header' });
    const shown = selection.shown.map((f) => f.path);

    expect(shown.slice(0, 2)).toEqual(['index.html', 'src/main.js']);
    // theme.js owns the dark/light toggle; index.html has the <header>;
    // app-shell.js builds the header's nav.
    expect(shown).toContain('src/theme.js');
    expect(shown).toContain('src/app-shell.js');
    const themeAt = shown.indexOf('src/theme.js');
    const firstUnmatched = shown.findIndex((p) => selection.shown.find((f) => f.path === p)?.why === 'source');
    expect(firstUnmatched === -1 || themeAt < firstUnmatched).toBe(true);
  });

  it('never inlines boilerplate the system prompt already covers, or scaffold internals', async () => {
    const files = await habitTrackerProject();
    const selection = selectFollowUpPreFlightFiles({ files, prompt: 'Add a dark mode toggle in the header' });
    const everything = [...selection.shown.map((f) => f.path), ...selection.omitted];
    for (const boilerplate of ['LICENSE', 'README.md', 'CONTEXT.md', 'DESIGN.md', 'RULES.md', 'package.json', 'tsconfig.json', 'assets/preview-inspector.js', 'assets/favicon.svg']) {
      expect(everything).not.toContain(boilerplate);
    }
  });

  it('lists the files it leaves out so the model reads them on demand', async () => {
    const files = await habitTrackerProject();
    const selection = selectFollowUpPreFlightFiles({ files, prompt: 'Add a dark mode toggle in the header' });
    const block = formatFollowUpPreFlightBlock(selection);
    expect(selection.complete).toBe(false);
    expect(block).toContain('PARTIAL');
    expect(block).toContain('Files not shown (use `read_file` before editing):');
    for (const omitted of selection.omitted) expect(block).toContain(omitted);
    expect(selection.omitted).toContain('src/weekly-chart.js');
  });

  it('sends a small project complete, with the marker the edit instruction keys on', () => {
    const files: ProjectFile[] = [
      { path: 'index.html', content: '<main id="app"></main>' },
      { path: 'src/main.js', content: 'console.log(1);' },
      { path: 'src/pages/home.js', content: 'export default () => {};' },
      { path: 'README.md', content: '# readme' },
    ];
    const selection = selectFollowUpPreFlightFiles({ files, prompt: 'make the header blue' });
    expect(selection.complete).toBe(true);
    expect(selection.shown.map((f) => f.path)).toEqual(['index.html', 'src/main.js', 'src/pages/home.js']);
    expect(formatFollowUpPreFlightBlock(selection)).toContain('complete source');
    expect(formatFollowUpPreFlightBlock(selection)).toContain('console.log(1);');
  });

  it('truncates the last file that fits and names the rest', () => {
    const files: ProjectFile[] = [
      { path: 'index.html', content: 'x'.repeat(500) },
      { path: 'src/main.js', content: 'y'.repeat(500) },
      { path: 'src/big.js', content: 'z'.repeat(500) },
    ];
    const selection = selectFollowUpPreFlightFiles({ files, prompt: 'big change', maxBytes: 1_250, fillBytes: 1_250 });
    expect(selection.shown.map((f) => [f.path, f.truncated])).toEqual([
      ['index.html', false], ['src/main.js', false], ['src/big.js', true],
    ]);
    expect(selection.omitted).toEqual(['src/big.js']);
    expect(formatFollowUpPreFlightBlock(selection)).toContain('truncated');
  });
});

describe('follow-up prompt size (vanilla scaffold + habit tracker, 31 files)', () => {
  it('shrinks the inlined source and still carries the files the request touches', async () => {
    const files = await habitTrackerProject();
    expect(files.length).toBe(31);
    const prompt = 'Add a dark mode toggle in the header';

    const before = legacyPreFlightBlock(files);
    const selection = selectFollowUpPreFlightFiles({ files, prompt });
    const after = formatFollowUpPreFlightBlock(selection);

    const beforeFiles = [...before.matchAll(/^### (.+)$/gm)].map((m) => m[1]);
    const afterFiles = selection.shown.map((f) => f.path);
    // eslint-disable-next-line no-console
    console.log(`[follow-up pre-flight] before: ${before.length} chars, ${beforeFiles.length} files inlined; after: ${after.length} chars, ${afterFiles.length} files inlined (${selection.omitted.length} listed for read_file)`);
    // eslint-disable-next-line no-console
    console.log(`[follow-up pre-flight] before inlined: ${beforeFiles.join(', ')}`);
    // eslint-disable-next-line no-console
    console.log(`[follow-up pre-flight] after inlined: ${afterFiles.join(', ')}`);

    // The selection fills a fixed byte budget with scaffold sources after the
    // entry and request files, so the ratio tracks the starter's size (the
    // overview/settings pages and the primitives in components.css).
    expect(after.length).toBeLessThan(before.length * 0.75);
    expect(afterFiles).toEqual(expect.arrayContaining(['index.html', 'src/main.js', 'src/theme.js']));
    // The legacy block spent its budget on boilerplate the request never touches.
    expect(beforeFiles).toEqual(expect.arrayContaining(['LICENSE', 'README.md', 'CONTEXT.md']));
    expect(afterFiles).not.toContain('LICENSE');
  });
});
