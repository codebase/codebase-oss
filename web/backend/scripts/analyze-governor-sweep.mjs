#!/usr/bin/env node
/**
 * Grind a governor-comparison sweep dir into a per-model report.
 *
 * Usage:
 *   node scripts/analyze-governor-sweep.mjs <sweep-dir>
 *   node scripts/analyze-governor-sweep.mjs /tmp/sweep-governor-comparison-2026-04-26T02-11-10
 *
 * Reads every *.jsonl in <sweep-dir>/<model>/ and aggregates:
 *   - completion vs failure outcomes
 *   - governor-summary fields (totalNudges, nudgesByReason, hotFiles, etc)
 *   - first-intervention-turn distribution
 *   - tool-call distribution (write/edit/read/etc)
 *   - per-run row + per-model summary
 *
 * Output is markdown to stdout — pipe to a file for sharing.
 */

import { promises as fs } from 'fs';
import path from 'path';

const sweepDir = process.argv[2];
if (!sweepDir) {
  console.error('Usage: analyze-governor-sweep.mjs <sweep-dir>');
  process.exit(1);
}

/** Read every JSONL trace under <sweepDir>/**\/*.jsonl. */
async function findTraces(root) {
  const out = [];
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isDirectory()) {
      out.push(...await findTraces(full));
    } else if (e.isFile() && e.name.endsWith('.jsonl')) {
      out.push(full);
    }
  }
  return out;
}

/** Parse a trace file into a per-build record. */
async function parseTrace(file) {
  const text = await fs.readFile(file, 'utf-8');
  const lines = text.split('\n').filter(Boolean);

  const record = {
    file: path.basename(file),
    model: null,
    scaffold: null,
    prompt: null,
    isFollowUp: false,
    outcome: null,
    durationMs: null,
    turns: 0,
    fileCount: 0,
    toolCalls: {},
    governor: null,        // build-governor-summary payload
    governorEvents: [],    // every build-governor event
    fatalError: null,
  };

  let runStart = null;

  for (const line of lines) {
    let evt;
    try { evt = JSON.parse(line); } catch { continue; }

    if (evt.kind === 'run-start') {
      runStart = new Date(evt.ts).getTime();
      record.model = evt.model || null;
      record.scaffold = evt.scaffold || null;
      record.prompt = evt.prompt || null;
      record.isFollowUp = !!evt.isFollowUp;
      continue;
    }

    if (evt.kind === 'run-end') {
      record.outcome = evt.outcome || null;
      if (runStart) record.durationMs = new Date(evt.ts).getTime() - runStart;
      continue;
    }

    if (evt.kind !== 'ws') continue;
    const t = evt.type;
    const p = evt.payload || {};

    if (t === 'tool-executing' && p.toolName) {
      record.toolCalls[p.toolName] = (record.toolCalls[p.toolName] || 0) + 1;
    }
    if (t === 'turn-start') record.turns += 1;
    if (t === 'file-created') record.fileCount += 1;
    if (t === 'build-governor') record.governorEvents.push({
      ts: evt.ts,
      kind: p.kind, reason: p.reason, nudgeCount: p.nudgeCount, detail: p.detail,
    });
    if (t === 'build-governor-summary') record.governor = {
      enabled: p.enabled,
      intervened: p.intervened,
      totalNudges: p.totalNudges,
      nudgesByReason: p.nudgesByReason,
      firstInterventionTurn: p.firstInterventionTurn,
      hotFiles: p.hotFiles,
      flakyTools: p.flakyTools,
    };
    if (t === 'error' && p.fatal) record.fatalError = p.error || p.message || 'unknown';
  }

  return record;
}

function pct(n, total) {
  if (!total) return '0%';
  return `${Math.round((n / total) * 100)}%`;
}

function summarizeModel(records) {
  const total = records.length;
  const completed = records.filter((r) => r.outcome === 'completed').length;
  const intervened = records.filter((r) => r.governor?.intervened).length;
  const recovered = records.filter((r) => r.governor?.intervened && r.outcome === 'completed').length;
  const stopped = records.filter((r) => r.governorEvents.some((e) => e.kind === 'stop')).length;

  const nudgeReasons = {};
  let totalNudges = 0;
  const interventionTurns = [];
  const hotFiles = [];
  const flakyTools = [];

  for (const r of records) {
    const g = r.governor;
    if (!g) continue;
    totalNudges += g.totalNudges || 0;
    for (const [reason, count] of Object.entries(g.nudgesByReason || {})) {
      nudgeReasons[reason] = (nudgeReasons[reason] || 0) + count;
    }
    if (typeof g.firstInterventionTurn === 'number') {
      interventionTurns.push(g.firstInterventionTurn);
    }
    for (const h of g.hotFiles || []) hotFiles.push(h);
    for (const t of g.flakyTools || []) flakyTools.push(t);
  }

  // Tool call totals
  const toolTotals = {};
  for (const r of records) {
    for (const [tool, count] of Object.entries(r.toolCalls)) {
      toolTotals[tool] = (toolTotals[tool] || 0) + count;
    }
  }

  // Duration stats
  const durations = records
    .filter((r) => typeof r.durationMs === 'number')
    .map((r) => r.durationMs);
  durations.sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor(durations.length / 2)] : 0;
  const mean = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;

  return {
    total,
    completed,
    intervened,
    recovered,
    stopped,
    completionRate: pct(completed, total),
    interventionRate: pct(intervened, total),
    recoveryRate: pct(recovered, intervened),
    stopRate: pct(stopped, total),
    totalNudges,
    avgNudgesPerBuild: total ? (totalNudges / total).toFixed(2) : '0',
    nudgeReasons,
    medianDurationS: Math.round(median / 1000),
    meanDurationS: Math.round(mean / 1000),
    interventionTurnMedian: interventionTurns.length
      ? interventionTurns.sort((a, b) => a - b)[Math.floor(interventionTurns.length / 2)]
      : null,
    hotFilesTotal: hotFiles.length,
    flakyToolsTotal: flakyTools.length,
    toolTotals,
  };
}

function md(records) {
  const byModel = new Map();
  for (const r of records) {
    if (!r.model) continue;
    if (!byModel.has(r.model)) byModel.set(r.model, []);
    byModel.get(r.model).push(r);
  }

  const lines = [];
  lines.push('# Governor sweep analysis');
  lines.push('');
  lines.push(`- **Sweep dir:** \`${sweepDir}\``);
  lines.push(`- **Total runs:** ${records.length}`);
  lines.push(`- **Models:** ${[...byModel.keys()].join(', ')}`);
  lines.push('');

  // Per-model summary table
  lines.push('## Per-model summary');
  lines.push('');
  lines.push('| metric | ' + [...byModel.keys()].join(' | ') + ' |');
  lines.push('|---|' + [...byModel.keys()].map(() => '---').join('|') + '|');
  const summaries = new Map([...byModel.entries()].map(([m, rs]) => [m, summarizeModel(rs)]));
  const row = (label, key, fmt = (v) => v) => {
    lines.push(`| ${label} | ${[...summaries.values()].map((s) => fmt(s[key])).join(' | ')} |`);
  };
  row('builds', 'total');
  row('completed', 'completed', (v) => v + '');
  row('completion rate', 'completionRate');
  row('governor intervened', 'intervened');
  row('intervention rate', 'interventionRate');
  row('recovered when intervened', 'recovered');
  row('recovery rate', 'recoveryRate');
  row('stopped by governor', 'stopped');
  row('avg nudges per build', 'avgNudgesPerBuild');
  row('total nudges', 'totalNudges');
  row('median first-intervention turn', 'interventionTurnMedian', (v) => v ?? '—');
  row('hot files (≥3 touches)', 'hotFilesTotal');
  row('flaky tools (≥2 fails)', 'flakyToolsTotal');
  row('median duration (s)', 'medianDurationS');
  row('mean duration (s)', 'meanDurationS');
  lines.push('');

  // Nudge reasons per model
  lines.push('## Nudge reasons by model');
  lines.push('');
  const allReasons = new Set();
  for (const s of summaries.values()) {
    for (const r of Object.keys(s.nudgeReasons)) allReasons.add(r);
  }
  if (allReasons.size === 0) {
    lines.push('_No nudges fired during this sweep._');
  } else {
    lines.push('| reason | ' + [...byModel.keys()].join(' | ') + ' |');
    lines.push('|---|' + [...byModel.keys()].map(() => '---').join('|') + '|');
    for (const reason of allReasons) {
      const cells = [...byModel.keys()].map((m) => summaries.get(m).nudgeReasons[reason] || 0);
      lines.push(`| ${reason} | ${cells.join(' | ')} |`);
    }
  }
  lines.push('');

  // Tool call totals per model
  lines.push('## Tool call totals by model');
  lines.push('');
  const allTools = new Set();
  for (const s of summaries.values()) {
    for (const t of Object.keys(s.toolTotals)) allTools.add(t);
  }
  if (allTools.size > 0) {
    lines.push('| tool | ' + [...byModel.keys()].join(' | ') + ' |');
    lines.push('|---|' + [...byModel.keys()].map(() => '---').join('|') + '|');
    for (const tool of [...allTools].sort()) {
      const cells = [...byModel.keys()].map((m) => summaries.get(m).toolTotals[tool] || 0);
      lines.push(`| ${tool} | ${cells.join(' | ')} |`);
    }
  }
  lines.push('');

  // Per-run table
  lines.push('## Per-run rows');
  lines.push('');
  lines.push('| model | scaffold | outcome | duration (s) | turns | files | nudges | reasons | first turn | stop reason |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of records) {
    const g = r.governor || {};
    const reasons = Object.entries(g.nudgesByReason || {})
      .map(([k, v]) => `${k}×${v}`).join(', ') || '—';
    const stopEvt = r.governorEvents.find((e) => e.kind === 'stop');
    const stopReason = stopEvt ? stopEvt.reason : '—';
    lines.push(
      `| ${r.model} | ${r.scaffold} | ${r.outcome || '?'} | ` +
      `${Math.round((r.durationMs || 0) / 1000)} | ${r.turns} | ${r.fileCount} | ` +
      `${g.totalNudges ?? 0} | ${reasons} | ` +
      `${g.firstInterventionTurn ?? '—'} | ${stopReason} |`,
    );
  }
  lines.push('');

  return lines.join('\n');
}

const traces = await findTraces(sweepDir);
const records = [];
for (const t of traces) {
  try {
    records.push(await parseTrace(t));
  } catch (err) {
    console.error(`Failed to parse ${t}: ${err.message}`);
  }
}
console.log(md(records));
