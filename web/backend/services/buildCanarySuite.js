import path from 'node:path';

export const MATERIAL_DURATION_REGRESSION_PCT = 25;

export const BUILD_CANARY_CASES = [
  {
    id: 'vanilla-landing',
    scaffold: 'scaffold-vanilla',
    prompt: 'Build a pricing landing page with a hero, three plan cards, FAQs, and one CTA.',
    expectedIntent: 'pricing landing page with hero, plan cards, FAQs, and CTA',
    timeoutMin: 8,
  },
  {
    id: 'react-dashboard',
    scaffold: 'scaffold-react',
    prompt: 'Build a founder metrics dashboard with KPI cards, a filtered activity list, and empty states.',
    expectedIntent: 'founder metrics dashboard with KPI cards, filters, activity list, and empty states',
    timeoutMin: 12,
  },
  {
    id: 'next-docs',
    scaffold: 'scaffold-next',
    prompt: 'Build a documentation home page with quick-start cards, search affordance, and changelog preview.',
    expectedIntent: 'documentation home page with quick-start cards, search affordance, and changelog preview',
    timeoutMin: 14,
  },
];

export function normalizeCanaryCaseIds(value) {
  if (!value) return BUILD_CANARY_CASES.map((canary) => canary.id);
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function selectBuildCanaryCases({ only } = {}) {
  const selected = new Set(normalizeCanaryCaseIds(only));
  const cases = BUILD_CANARY_CASES.filter((canary) => selected.has(canary.id));
  const missing = [...selected].filter((id) => !BUILD_CANARY_CASES.some((canary) => canary.id === id));
  if (missing.length > 0) {
    throw new Error(`Unknown build canary case(s): ${missing.join(', ')}`);
  }
  return cases;
}

export function createBuildCanaryCommand({
  caseDef,
  scriptPath,
  backend,
  model,
  user,
  maxRepairAttempts = 1,
  browserTimeoutMs = 20_000,
  skipBrowserSmoke = false,
}) {
  const args = [
    scriptPath,
    '--scaffold', caseDef.scaffold,
    '--prompt', caseDef.prompt,
    '--expected-intent', caseDef.expectedIntent,
    '--backend', backend,
    '--user', user,
    '--browser-timeout-ms', String(browserTimeoutMs),
    '--max-repair-attempts', String(maxRepairAttempts),
  ];
  if (model) args.push('--model', model);
  if (skipBrowserSmoke) args.push('--skip-browser-smoke');
  return args;
}

export function defaultBuildCanaryArtifactDir(repoRoot, label = 'production-build-canaries') {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return path.resolve(repoRoot, 'output', 'build-canaries', `${label}-${stamp}`);
}

export function summarizeBuildCanaryResults(results, baseline = {}) {
  const failures = [];
  for (const result of results) {
    if (!result.ok) {
      failures.push({
        caseId: result.caseId,
        reason: result.timedOut ? 'timeout' : `exit ${result.exitCode ?? 'unknown'}`,
      });
      continue;
    }

    const baselineSeconds = Number(baseline[result.caseId]?.elapsedSec);
    if (!Number.isFinite(baselineSeconds) || baselineSeconds <= 0) continue;
    const regressionPct = ((Number(result.elapsedSec) - baselineSeconds) / baselineSeconds) * 100;
    if (regressionPct > MATERIAL_DURATION_REGRESSION_PCT) {
      failures.push({
        caseId: result.caseId,
        reason: `duration regressed ${regressionPct.toFixed(1)}%`,
      });
    }
  }
  return {
    ok: failures.length === 0,
    failures,
  };
}
