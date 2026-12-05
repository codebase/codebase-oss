#!/usr/bin/env node
/**
 * Proof report: turns the probe logs of one release into a single
 * POST /api/v1/proof/runs, which the public /proof page reads back.
 *
 *   node web/scripts/proof-report.mjs <log-dir> --release <name> --sha <sha> [--base <url>] [--dry-run]
 *
 * <log-dir> holds the captured output of each probe, either one file per
 * probe (agent-journey-smoke.log, publish-scaffold-react.log,
 * base-agent-probe.log) or one summary file with prefixed lines. A run is
 * any line of the form
 *
 *   [<probe>: ]<passed>/<total> checks passed[; failed: <check>; <check>]
 *
 * which is the last line every probe script prints. The probe name is the
 * prefix when there is one, else the file name without its extension; the
 * duration is the last `[ NNNs]` timestamp the probe logged; the failed
 * checks become the run's notes. A later summary for the same probe
 * replaces an earlier one, so a rerun in the same log wins.
 *
 * --dry-run prints the payload and exits without the key or the network.
 * Otherwise CODEBASE_ADMIN_API_KEY, a key holding admin:*, is required.
 * Exit 2 is bad usage or no runs found, 1 is a refused post.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SUMMARY = /^(?:(?<probe>[^\s:][^:\n]{0,78}?):\s*)?(?<passed>\d+)\/(?<total>\d+) checks passed(?:;\s*failed:\s*(?<failed>.+))?\s*$/;
const TIMESTAMP = /^\[\s*(\d+)s\]/;
const NOTES_MAX = 500;
const DEFAULT_BASE = 'https://codebase.design';

/** Every run a probe log reports, keyed by probe name, last summary wins. */
export function parseProbeLog(text, fallbackProbe) {
  const runs = new Map();
  let lastSecond = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    const stamp = line.match(TIMESTAMP);
    if (stamp) lastSecond = Number(stamp[1]);
    const summary = line.match(SUMMARY);
    if (!summary) continue;
    const { probe = fallbackProbe, passed, total, failed } = summary.groups;
    if (!probe) continue;
    const run = { probe: probe.trim(), passed: Number(passed), total: Number(total) };
    if (lastSecond !== null) run.durationMs = lastSecond * 1000;
    if (failed) run.notes = `failed: ${failed.trim()}`.slice(0, NOTES_MAX);
    runs.set(run.probe, run);
  }
  return [...runs.values()];
}

/** Reads every log in a directory (not recursive, hidden files skipped). */
export function collectRuns(dir) {
  const runs = new Map();
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.')) continue;
    const file = path.join(dir, name);
    if (!statSync(file).isFile()) continue;
    const probe = name.replace(/\.(log|txt|out)$/i, '');
    for (const run of parseProbeLog(readFileSync(file, 'utf8'), probe)) runs.set(run.probe, run);
  }
  return [...runs.values()];
}

export function parseArgs(argv) {
  const opts = { dir: null, release: null, sha: null, base: DEFAULT_BASE, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--release' || arg === '--sha' || arg === '--base') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      opts[arg.slice(2)] = value;
      i += 1;
    } else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`);
    else if (opts.dir) throw new Error('only one log directory is accepted');
    else opts.dir = arg;
  }
  if (!opts.dir) throw new Error('log directory is required');
  if (!opts.release) throw new Error('--release <name> is required');
  if (!opts.sha) throw new Error('--sha <sha> is required');
  opts.base = opts.base.replace(/\/+$/, '');
  return opts;
}

export function buildPayload({ dir, release, sha }) {
  return { releaseSha: sha, releaseName: release, runs: collectRuns(dir) };
}

/**
 * @param {object} payload
 * @param {{ base?: string, key?: string, fetchImpl?: typeof fetch }} [options]
 */
export async function postRun(payload, { base = DEFAULT_BASE, key, fetchImpl = fetch } = {}) {
  if (!key) throw new Error('CODEBASE_ADMIN_API_KEY is required to post a run');
  const res = await fetchImpl(`${base}/api/v1/proof/runs`, {
    method: 'POST',
    headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) throw new Error(`POST /api/v1/proof/runs answered ${res.status}: ${json?.error || text.slice(0, 200)}`);
  return json;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\nUsage: node web/scripts/proof-report.mjs <log-dir> --release <name> --sha <sha> [--base <url>] [--dry-run]`);
    process.exit(2);
  }
  const payload = buildPayload(opts);
  if (payload.runs.length === 0) {
    console.error(`no "N/M checks passed" lines found in ${opts.dir}`);
    process.exit(2);
  }
  if (opts.dryRun) {
    console.log(JSON.stringify(payload, null, 2));
    return;
  }
  try {
    const recorded = await postRun(payload, { base: opts.base, key: process.env.CODEBASE_ADMIN_API_KEY });
    console.log(`recorded ${recorded.releaseName} (${recorded.releaseSha}) ok=${recorded.ok} at ${new Date(recorded.recordedAt).toISOString()}`);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
