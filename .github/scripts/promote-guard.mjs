#!/usr/bin/env node
/**
 * Fail a master PR whose changed paths are not cleared in the promotion
 * allowlist.
 *
 * Deliberately simple: prefix matching over `.github/promotion-allowlist.yml`,
 * no YAML dependency, no clever globbing. A gate nobody can read in thirty
 * seconds is a gate people route around.
 *
 * Exit 0 = every changed path is covered. Exit 1 = something needs a decision.
 *
 * Run locally before opening a PR:
 *   BASE_SHA=origin/master HEAD_SHA=HEAD node .github/scripts/promote-guard.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const ALLOWLIST = path.join(ROOT, '.github', 'promotion-allowlist.yml');

/**
 * Minimal reader for the `- scope: … / reason: …` shape this file uses.
 * Returns { allow: string[], deny: string[] }.
 */
function readAllowlist(text) {
  const allow = [];
  const deny = [];
  let section = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (/^allow:\s*$/.test(line)) { section = allow; continue; }
    if (/^deny:\s*$/.test(line)) { section = deny; continue; }
    if (/^[a-z_]+:/.test(line) && !/^\s/.test(line)) { section = null; continue; }
    const m = line.match(/^\s*-\s*scope:\s*(.+?)\s*$/);
    if (m && section) section.push(m[1].replace(/^["']|["']$/g, ''));
  }
  return { allow, deny };
}

function changedFiles() {
  const base = process.env.BASE_SHA;
  const head = process.env.HEAD_SHA || 'HEAD';
  if (!base) {
    console.error('BASE_SHA is not set — cannot determine what this PR changes.');
    process.exit(1);
  }
  const out = execFileSync('git', ['diff', '--name-only', `${base}...${head}`], {
    cwd: ROOT, encoding: 'utf8',
  });
  return out.split('\n').filter(Boolean);
}

const { allow, deny } = readAllowlist(fs.readFileSync(ALLOWLIST, 'utf8'));
const files = changedFiles();

if (files.length === 0) {
  console.log('No changed files — nothing to promote.');
  process.exit(0);
}

const covered = (f) => allow.some((s) => f === s || f.startsWith(s));
const denied = (f) => deny.some((s) => f === s || f.startsWith(s));

const blockedByDeny = files.filter(denied);
const uncovered = files.filter((f) => !denied(f) && !covered(f));

console.log(`Checking ${files.length} changed path(s) against ${allow.length} allow scope(s).\n`);

if (blockedByDeny.length === 0 && uncovered.length === 0) {
  console.log('All changed paths are cleared for promotion.');
  process.exit(0);
}

if (blockedByDeny.length) {
  console.error('BLOCKED — these paths are on the deny list and always need their own entry:');
  for (const f of blockedByDeny) console.error(`  ${f}`);
  console.error('');
}

if (uncovered.length) {
  console.error('NOT CLEARED — these paths have no entry in .github/promotion-allowlist.yml:');
  for (const f of uncovered) console.error(`  ${f}`);
  console.error('');
  console.error('If they are ready for production, add an entry:');
  console.error('');
  console.error('  - scope: <path prefix>');
  console.error('    reason: <why it is ready>');
  console.error('    approved_by: "@you"');
  console.error(`    date: ${new Date().toISOString().slice(0, 10)}`);
  console.error('');
  console.error('If they are NOT ready, leave them on dev — that is the point of this gate.');
}

process.exit(1);
