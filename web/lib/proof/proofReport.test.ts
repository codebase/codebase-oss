import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildPayload, collectRuns, parseArgs, parseProbeLog, postRun } from '../../scripts/proof-report.mjs';

const JOURNEY_LOG = `[   0s] settings opened
[   3s] PASS key created {"scopes":["builds:write","builds:read","projects:read"]}
[ 148s] PASS build completed
[ 602s] PASS hosted MCP lists tools
[ 611s] PASS key revoked
Preview:  all checks passed

22/22 checks passed
`;

const PUBLISH_LOG = `[   2s] PASS build accepted (scaffold-react)
[ 190s] FAIL rollback serves the earlier deploy {"status":409}
[ 201s] FAIL unpublish answers 404 {"status":200}

12/14 checks passed; failed: rollback serves the earlier deploy; unpublish answers 404
`;

describe('proof-report parser', () => {
  it('reads a prefixed summary file with one line per probe', () => {
    const runs = parseProbeLog(
      'agent-journey-smoke: 22/22 checks passed\npublish scaffold-react: 14/14 checks passed\nbase-agent-probe: 15/15 checks passed\n',
      'summary',
    );
    expect(runs).toEqual([
      { probe: 'agent-journey-smoke', passed: 22, total: 22 },
      { probe: 'publish scaffold-react', passed: 14, total: 14 },
      { probe: 'base-agent-probe', passed: 15, total: 15 },
    ]);
  });

  it('names an unprefixed log after its file and times it by the last probe timestamp', () => {
    expect(parseProbeLog(JOURNEY_LOG, 'agent-journey-smoke')).toEqual([
      { probe: 'agent-journey-smoke', passed: 22, total: 22, durationMs: 611_000 },
    ]);
  });

  it('keeps the failed checks as notes', () => {
    expect(parseProbeLog(PUBLISH_LOG, 'publish-scaffold-react')).toEqual([
      {
        probe: 'publish-scaffold-react',
        passed: 12,
        total: 14,
        durationMs: 201_000,
        notes: 'failed: rollback serves the earlier deploy; unpublish answers 404',
      },
    ]);
  });

  it('lets a rerun in the same log replace the earlier summary', () => {
    const runs = parseProbeLog(`${PUBLISH_LOG}\n[  90s] PASS rollback serves the earlier deploy\n\n14/14 checks passed\n`, 'publish-scaffold-react');
    expect(runs).toEqual([{ probe: 'publish-scaffold-react', passed: 14, total: 14, durationMs: 90_000 }]);
  });

  it('ignores prose that is not a probe summary', () => {
    expect(parseProbeLog('Preview:  all checks passed\n3 of 4 checks passed\n', 'x')).toEqual([]);
  });

  it('caps notes at the length the API accepts', () => {
    const [run] = parseProbeLog(`0/1 checks passed; failed: ${'a'.repeat(900)}`, 'p');
    expect(run.notes).toHaveLength(500);
  });
});

describe('proof-report directory and payload', () => {
  function logDir() {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'proof-logs-'));
    writeFileSync(path.join(dir, 'agent-journey-smoke.log'), JOURNEY_LOG);
    writeFileSync(path.join(dir, 'publish-scaffold-react.log'), PUBLISH_LOG);
    writeFileSync(path.join(dir, 'base-agent-probe.txt'), '[ 431s] PASS export is a zip\n\n15/15 checks passed\n');
    writeFileSync(path.join(dir, '.DS_Store'), '9/9 checks passed');
    mkdirSync(path.join(dir, 'nested'));
    writeFileSync(path.join(dir, 'nested', 'ignored.log'), 'ignored: 1/1 checks passed');
    return dir;
  }

  it('collects one run per log file, skipping hidden files and subdirectories', () => {
    expect(collectRuns(logDir()).map((r: { probe: string }) => r.probe)).toEqual([
      'agent-journey-smoke',
      'base-agent-probe',
      'publish-scaffold-react',
    ]);
  });

  it('builds the body POST /api/v1/proof/runs validates', () => {
    const payload = buildPayload({ dir: logDir(), release: 'engine32', sha: 'bbaf510c' });
    expect(payload).toMatchObject({ releaseSha: 'bbaf510c', releaseName: 'engine32' });
    expect(payload.runs).toHaveLength(3);
    for (const run of payload.runs) {
      expect(run.passed).toBeLessThanOrEqual(run.total);
      expect(run.probe.length).toBeLessThanOrEqual(80);
    }
  });

  it('parses the release chain command line', () => {
    expect(parseArgs(['/var/log/probes', '--release', 'engine32', '--sha', 'bbaf510c', '--dry-run'])).toEqual({
      dir: '/var/log/probes', release: 'engine32', sha: 'bbaf510c', base: 'https://codebase.design', dryRun: true,
    });
    expect(parseArgs(['logs', '--release', 'r', '--sha', 's', '--base', 'http://127.0.0.1:3001/']).base).toBe('http://127.0.0.1:3001');
    expect(() => parseArgs(['logs', '--release', 'r'])).toThrow(/--sha/);
    expect(() => parseArgs(['--release', 'r', '--sha', 's'])).toThrow(/log directory/);
    expect(() => parseArgs(['logs', '--release', '--sha', 's'])).toThrow(/--release needs a value/);
    expect(() => parseArgs(['logs', '--release', 'r', '--sha', 's', '--verbose'])).toThrow(/unknown option/);
  });

  it('posts with the admin key header and surfaces a refusal', async () => {
    const payload = { releaseSha: 'bbaf510c', releaseName: 'engine32', runs: [{ probe: 'base-agent-probe', passed: 15, total: 15 }] };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ...payload, recordedAt: 1, ok: true }), { status: 201 }));
    const recorded = await postRun(payload, { base: 'https://codebase.design', key: 'cb_live_admin', fetchImpl });
    expect(recorded.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith('https://codebase.design/api/v1/proof/runs', expect.objectContaining({
      method: 'POST',
      headers: { 'X-API-Key': 'cb_live_admin', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }));

    const refused = vi.fn(async () => new Response(JSON.stringify({ error: 'Missing required scope: admin:*' }), { status: 403 }));
    await expect(postRun(payload, { key: 'cb_live_limited', fetchImpl: refused })).rejects.toThrow(/403: Missing required scope: admin:\*/);
    await expect(postRun(payload, { key: '' })).rejects.toThrow(/CODEBASE_ADMIN_API_KEY/);
  });

  it('documents the command the release chain runs', () => {
    const source = readFileSync(path.resolve(__dirname, '..', '..', 'scripts', 'proof-report.mjs'), 'utf8');
    expect(source).toContain('node web/scripts/proof-report.mjs <log-dir> --release <name> --sha <sha> [--base <url>] [--dry-run]');
    expect(source).toContain('CODEBASE_ADMIN_API_KEY');
  });
});
