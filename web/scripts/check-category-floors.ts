/**
 * Census of system prompt counts per leaf tag and per scaffold.
 *
 * Counts come from `generateAll()` in `./generate-prompts.ts`, so the census
 * runs offline with no database.
 *
 * Floor is 500 per leaf — every category must hold at least 500 prompts.
 * Existing-family leaves (`dashboard`, `landing-page`, `e-commerce`, ...)
 * are advisory until Group 6 flips the gate to enforcing; new-family
 * leaves (`crypto`, `tiktok`, `chatgpt`, ...) fail CI under --enforce.
 *
 * Usage:
 *   tsx scripts/check-category-floors.ts
 *     [--enforce]              fail with exit 1 on any tracked leaf below floor
 *     [--floor=500]            per-leaf floor (default 500)
 *     [--out=path]             JSON snapshot path (default scripts/.prompts-census.json)
 *     [--validate]             additionally fail if any prompt has invalid scaffold
 *                              or a missing/empty title; runs in advisory mode too
 */

import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { generateAll } from './generate-prompts';
import type { Prompt } from './generate-prompts';
import {
  SCAFFOLD_IDS,
  SCAFFOLD_TAGS,
  TRACKED_FLOOR_TAGS,
  EXISTING_FAMILY_TAGS,
} from '../lib/promptTagCatalog';

const DEFAULT_FLOOR = 500;
const VALID_SCAFFOLDS = new Set<string>(SCAFFOLD_IDS);

interface Args {
  enforce: boolean;
  floor: number;
  out: string;
  validate: boolean;
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  const here = typeof __dirname === 'string'
    ? __dirname
    : dirname(fileURLToPath(import.meta.url));
  let enforce = false;
  let floor = DEFAULT_FLOOR;
  let out = resolve(here, '.prompts-census.json');
  let validate = false;
  for (const a of args) {
    if (a === '--enforce') enforce = true;
    else if (a === '--validate') validate = true;
    else if (a.startsWith('--floor=')) floor = parseInt(a.slice(8), 10);
    else if (a.startsWith('--out=')) out = a.slice(6);
  }
  if (!Number.isFinite(floor) || floor <= 0) {
    throw new Error(`--floor must be a positive integer, got ${floor}`);
  }
  return { enforce, floor, out, validate };
}

function loadPrompts(): Prompt[] {
  return generateAll();
}

function countByTitle(prompts: Prompt[]): Prompt[] {
  const seen = new Set<string>();
  return prompts.filter((p) => {
    if (seen.has(p.title)) return false;
    seen.add(p.title);
    return true;
  });
}

interface Snapshot {
  generatedAt: string;
  total: number;
  floor: number;
  perScaffold: Record<string, number>;
  perTag: Record<string, number>;
  perTagPerScaffold: Record<string, Record<string, number>>;
  tracked: { tag: string; count: number }[];
  advisory: { tag: string; count: number }[];
  violations: { tag: string; count: number }[];
  advisoryViolations: { tag: string; count: number }[];
  promptsMissingScaffold: number;
  promptsInvalidScaffold: number;
  promptsMissingTitle: number;
  promptsMissingTags: number;
}

function buildSnapshot(prompts: Prompt[], floor: number): Snapshot {
  const perTag: Record<string, number> = {};
  const perScaffold: Record<string, number> = {};
  const perTagPerScaffold: Record<string, Record<string, number>> = {};
  let promptsMissingScaffold = 0;
  let promptsInvalidScaffold = 0;
  let promptsMissingTitle = 0;
  let promptsMissingTags = 0;

  for (const p of prompts) {
    if (!p.scaffold) promptsMissingScaffold++;
    else if (!VALID_SCAFFOLDS.has(p.scaffold)) promptsInvalidScaffold++;
    if (!p.title || p.title.trim().length === 0) promptsMissingTitle++;
    if (!Array.isArray(p.tags) || p.tags.length === 0) promptsMissingTags++;
    const sc = p.scaffold ?? 'unknown';
    perScaffold[sc] = (perScaffold[sc] || 0) + 1;
    for (const tag of p.tags ?? []) {
      perTag[tag] = (perTag[tag] || 0) + 1;
      perTagPerScaffold[tag] ||= {};
      perTagPerScaffold[tag][sc] = (perTagPerScaffold[tag][sc] || 0) + 1;
    }
  }

  const tracked = TRACKED_FLOOR_TAGS.map((tag) => ({ tag, count: perTag[tag] || 0 }));
  const advisory = EXISTING_FAMILY_TAGS.map((tag) => ({ tag, count: perTag[tag] || 0 }));
  const violations = tracked.filter((t) => t.count < floor);
  const advisoryViolations = advisory.filter((t) => t.count < floor);

  return {
    generatedAt: new Date().toISOString(),
    total: prompts.length,
    floor,
    perScaffold,
    perTag,
    perTagPerScaffold,
    tracked,
    advisory,
    violations,
    advisoryViolations,
    promptsMissingScaffold,
    promptsInvalidScaffold,
    promptsMissingTitle,
    promptsMissingTags,
  };
}

function printSummary(snap: Snapshot): void {
  const pad = (s: string, n: number) => s.padEnd(n);
  console.log('\nPrompt census');
  console.log(`  generated:           ${snap.generatedAt}`);
  console.log(`  total unique titles: ${snap.total}`);
  console.log(`  floor:               ${snap.floor}`);
  console.log(`  missing scaffold:    ${snap.promptsMissingScaffold}`);
  console.log(`  invalid scaffold:    ${snap.promptsInvalidScaffold}`);
  console.log(`  missing title:       ${snap.promptsMissingTitle}`);
  console.log(`  missing tags:        ${snap.promptsMissingTags}`);

  console.log(`\n  scaffolds:`);
  for (const s of SCAFFOLD_IDS) {
    console.log(`    ${pad(s, 10)} ${snap.perScaffold[s] || 0}`);
  }
  // Surface unexpected scaffold values that slipped past validation
  for (const sc of Object.keys(snap.perScaffold)) {
    if (!VALID_SCAFFOLDS.has(sc)) {
      console.log(`    ${pad(sc, 10)} ${snap.perScaffold[sc]}  INVALID`);
    }
  }
  void SCAFFOLD_TAGS;

  console.log(`\n  tracked leaves (new families — must reach ${snap.floor}):`);
  for (const t of [...snap.tracked].sort((a, b) => a.count - b.count)) {
    const flag = t.count < snap.floor ? ' BELOW FLOOR' : '';
    console.log(`    ${pad(t.tag, 16)} ${String(t.count).padStart(6)}${flag}`);
  }

  console.log(
    `\n  advisory leaves (existing families — same ${snap.floor} floor, advisory until Group 6 flips gate):`,
  );
  for (const t of [...snap.advisory].sort((a, b) => a.count - b.count)) {
    const flag = t.count < snap.floor ? ' below' : '';
    console.log(`    ${pad(t.tag, 22)} ${String(t.count).padStart(6)}${flag}`);
  }

  if (snap.violations.length > 0) {
    console.log(
      `\n  ${snap.violations.length} tracked leaves below floor of ${snap.floor}: ` +
        snap.violations.map((v) => `${v.tag}(${v.count})`).join(', '),
    );
  } else {
    console.log(`\n  All tracked leaves at or above floor of ${snap.floor}.`);
  }

  if (snap.advisoryViolations.length > 0) {
    console.log(
      `  ${snap.advisoryViolations.length} advisory leaves below floor of ${snap.floor}: ` +
        snap.advisoryViolations.map((v) => `${v.tag}(${v.count})`).join(', '),
    );
  }
}

function hasInvariantFailures(snap: Snapshot): boolean {
  return (
    snap.promptsMissingScaffold > 0 ||
    snap.promptsInvalidScaffold > 0 ||
    snap.promptsMissingTitle > 0 ||
    snap.promptsMissingTags > 0
  );
}

function main(): void {
  const { enforce, floor, out, validate } = parseArgs();
  const all = loadPrompts();
  const unique = countByTitle(all);
  const snapshot = buildSnapshot(unique, floor);

  writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
  printSummary(snapshot);

  console.log(`\n  snapshot written: ${out}`);

  // Invariant validation runs in both --validate and --enforce modes.
  // A missing/invalid scaffold or empty title is always wrong; advisory
  // floor violations are only fatal in --enforce + tracked combination.
  if (validate && hasInvariantFailures(snapshot)) {
    console.log('  --validate active and prompt invariants failed; exiting non-zero.\n');
    process.exit(2);
  }

  if (snapshot.violations.length > 0) {
    if (enforce) {
      console.log(`  --enforce active; exiting non-zero.\n`);
      process.exit(1);
    }
    console.log(`  advisory mode (no --enforce); exiting 0.\n`);
    return;
  }
  if (enforce && hasInvariantFailures(snapshot)) {
    console.log('  --enforce active and prompt invariants failed; exiting non-zero.\n');
    process.exit(2);
  }
  console.log('');
}

main();
