#!/usr/bin/env node
/**
 * Turn a pile of scored cases into a direction for the scaffolds.
 *
 * The point is NOT a bug list. A bug list tells you what broke; it does not
 * tell you what to change in RULES.md. What does that is the correlation:
 * *which skeleton* fails, *in which way*, *from which kind of prompt*. If
 * every "minecraft"-shaped brief on scaffold-3d-voxel ends up frozen, the fix
 * is a line in that scaffold's instructions, not a patch to one game.
 *
 * Usage:
 *   node scripts/eval-digest.mjs [dir=./eval-cases] [--json]
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const argv = process.argv.slice(2);
const JSON_OUT = argv.includes('--json');
const dir = argv.find((a) => !a.startsWith('--')) || 'eval-cases';

if (!fs.existsSync(dir)) {
  console.error(`no such directory: ${dir}\nDrop *.score.json files there (see eval:case) and re-run.`);
  process.exit(2);
}

const scores = fs.readdirSync(dir)
  .filter((f) => f.endsWith('.score.json'))
  .map((f) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      return null;
    }
  })
  .filter(Boolean);

if (!scores.length) {
  console.error(`no *.score.json in ${dir}`);
  process.exit(2);
}

/**
 * Content words from a brief, so prompts can be grouped by what they asked
 * for. Deliberately crude: the signal wanted is "these failures all came from
 * minecraft-ish prompts", which survives a stopword list and a stem-free
 * match. Anything cleverer would need tuning nobody would maintain.
 */
const STOP = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'with', 'without', 'for', 'from', 'into', 'onto',
  'you', 'your', 'they', 'them', 'it', 'its', 'is', 'are', 'be', 'can', 'that', 'this',
  'where', 'when', 'while', 'game', 'make', 'build', 'create', 'add', 'want', 'should',
  'of', 'in', 'on', 'to', 'as', 'at', 'by', 'i', 'me', 'my', 'we', 'us', 'so', 'if',
]);

function keywords(text) {
  return [...new Set(
    String(text || '').toLowerCase().match(/[a-z][a-z-]{2,}/g) || [],
  )].filter((w) => !STOP.has(w));
}

const byScaffold = new Map();
const byFailure = new Map();
const keywordFailures = new Map();

for (const s of scores) {
  const id = s.scaffoldId || '(auto)';
  if (!byScaffold.has(id)) byScaffold.set(id, { total: 0, failed: 0, kinds: new Map(), prompts: [] });
  const bucket = byScaffold.get(id);
  bucket.total++;

  const kinds = [...new Set((s.failures || []).map((f) => f.kind))];
  if (kinds.length) {
    bucket.failed++;
    bucket.prompts.push({ prompt: s.prompt, kinds });
    for (const k of kinds) {
      bucket.kinds.set(k, (bucket.kinds.get(k) || 0) + 1);
      byFailure.set(k, (byFailure.get(k) || 0) + 1);
    }
    // Correlate the brief's vocabulary with the failure kinds it produced.
    for (const w of keywords(s.prompt)) {
      if (!keywordFailures.has(w)) keywordFailures.set(w, { total: 0, kinds: new Map() });
      const kw = keywordFailures.get(w);
      kw.total++;
      for (const k of kinds) kw.kinds.set(k, (kw.kinds.get(k) || 0) + 1);
    }
  }
}

const digest = {
  schema: 'codebase.case-digest/1',
  cases: scores.length,
  failed: scores.filter((s) => (s.failures || []).length > 0).length,
  scaffolds: [...byScaffold.entries()].map(([id, b]) => ({
    scaffoldId: id,
    cases: b.total,
    failed: b.failed,
    failureRate: Number((b.failed / b.total).toFixed(2)),
    kinds: Object.fromEntries(b.kinds),
    failingPrompts: b.prompts.slice(0, 8),
  })).sort((a, b) => b.failureRate - a.failureRate || b.cases - a.cases),
  failureKinds: Object.fromEntries([...byFailure.entries()].sort((a, b) => b[1] - a[1])),
  // Only words that appear in more than one failing brief are worth reading —
  // a term seen once is a coincidence, not a pattern.
  promptSignals: [...keywordFailures.entries()]
    .filter(([, v]) => v.total > 1)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 20)
    .map(([word, v]) => ({ word, failingCases: v.total, kinds: Object.fromEntries(v.kinds) })),
};

if (JSON_OUT) {
  console.log(JSON.stringify(digest, null, 2));
  process.exit(0);
}

console.log(`\n${digest.cases} case(s), ${digest.failed} with at least one failure\n`);

console.log('BY SKELETON');
for (const s of digest.scaffolds) {
  const kinds = Object.entries(s.kinds).map(([k, n]) => `${k}×${n}`).join(' ') || '—';
  console.log(`  ${String(s.scaffoldId).padEnd(24)} ${s.failed}/${s.cases} failed   ${kinds}`);
}

if (Object.keys(digest.failureKinds).length) {
  console.log('\nBY FAILURE');
  for (const [kind, n] of Object.entries(digest.failureKinds)) {
    console.log(`  ${kind.padEnd(20)} ${n}`);
  }
}

if (digest.promptSignals.length) {
  console.log('\nPROMPT SIGNALS  (words recurring across failing briefs)');
  for (const p of digest.promptSignals) {
    const kinds = Object.entries(p.kinds).map(([k, n]) => `${k}×${n}`).join(' ');
    console.log(`  ${p.word.padEnd(20)} ${p.failingCases} failing   ${kinds}`);
  }
}

const worst = digest.scaffolds.find((s) => s.failed > 0);
if (worst) {
  console.log(`\nSTART HERE: ${worst.scaffoldId} — ${worst.failed}/${worst.cases} failing.`);
  for (const p of worst.failingPrompts.slice(0, 3)) {
    console.log(`  [${p.kinds.join(', ')}] ${String(p.prompt).slice(0, 90)}`);
  }
  console.log('\nFix in the scaffold, not the game: RULES.md / ART.md for guidance the model');
  console.log('missed, .codebase/codebase-check.mjs for something a check should have caught.');
} else {
  console.log('\nNo failures across these cases.');
}
