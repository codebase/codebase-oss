export function computeModelAttribution(session) {
  const ledger = session.buildLedger;
  if (!ledger || ledger.length === 0) return [];

  const totals = new Map();
  let grandTotal = 0;

  for (const entry of ledger) {
    const count = entry.fileCount || 0;
    totals.set(entry.model, (totals.get(entry.model) || 0) + count);
    grandTotal += count;
  }

  if (grandTotal === 0) {
    const buildCounts = new Map();
    for (const entry of ledger) {
      buildCounts.set(entry.model, (buildCounts.get(entry.model) || 0) + 1);
    }
    const totalBuilds = ledger.length;
    return [...buildCounts.entries()]
      .map(([model, count]) => ({
        model,
        fileCount: 0,
        builds: count,
        percentage: Math.round((count / totalBuilds) * 100),
      }))
      .sort((a, b) => b.percentage - a.percentage);
  }

  return [...totals.entries()]
    .map(([model, count]) => ({
      model,
      fileCount: count,
      percentage: Math.round((count / grandTotal) * 100),
    }))
    .sort((a, b) => b.percentage - a.percentage);
}

/**
 * First-pass success and usable-after-repair are different product signals:
 * blending them hid regressions in raw generation quality behind repair
 * spend. Classify every build terminally so dashboards can report the two
 * rates separately (audit P4).
 */
export function classifyBuildOutcomeTelemetry({
  valid,
  repairAttempts = 0,
  rolledBack = false,
  restoredBestCandidate = false,
} = {}) {
  if (valid) return repairAttempts > 0 ? 'repaired-success' : 'first-pass-success';
  if (rolledBack) return 'failed-rolled-back';
  if (restoredBestCandidate) return 'failed-best-candidate-restored';
  return 'failed';
}

export function computeConfidence({ valid, warningCount, repairAttempts, fileCount, previewErrors }) {
  let score = 100;
  if (!valid) score -= 40;
  score -= Math.min(warningCount * 8, 32);
  score -= (repairAttempts || 0) * 12;
  if (fileCount < 3) score -= 10;
  score -= Math.min((previewErrors || 0) * 10, 30);
  return Math.max(0, Math.min(100, score));
}
