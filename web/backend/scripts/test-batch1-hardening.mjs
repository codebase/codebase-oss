#!/usr/bin/env node
/**
 * Deterministic tests for Batch 1 hardening (claude-code audit #4, #7, #20):
 *   #4  parseRetryAfterMs — honor Retry-After / rate-limit-reset headers
 *   #7  isPotentiallyDestructiveCommand — fail-closed destructive detection
 *   #20 resolveMaxOutputTokens — single output-cap source of truth
 */
import { parseRetryAfterMs } from '../agent/streamOptions.js';
import { isPotentiallyDestructiveCommand } from '../agent/protectedPathGuard.js';
import { resolveMaxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS } from '../providers/registry.js';

let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('  ✗ FAIL:', msg); } else { console.log('  ✓', msg); } };
const H = (obj) => ({ get: (k) => (k.toLowerCase() in obj ? obj[k.toLowerCase()] : null) });

console.log('\n## #4 parseRetryAfterMs');
ok(parseRetryAfterMs(H({ 'retry-after': '5' })) === 5000, 'Retry-After: 5 → 5000ms');
ok(parseRetryAfterMs(H({ 'retry-after': '0' })) === 0, 'Retry-After: 0 → 0ms');
ok(parseRetryAfterMs(H({})) === null, 'no header → null (synthetic backoff)');
ok(parseRetryAfterMs(null) === null, 'null headers → null');
{
  const future = Math.floor(Date.now() / 1000) + 30;
  const ms = parseRetryAfterMs(H({ 'anthropic-ratelimit-unified-reset': String(future) }));
  ok(ms > 25000 && ms <= 30000, `anthropic unified-reset (epoch +30s) → ~30000ms (got ${ms})`);
}
{
  const dateHdr = new Date(Date.now() + 10000).toUTCString();
  const ms = parseRetryAfterMs(H({ 'retry-after': dateHdr }));
  ok(ms > 8000 && ms <= 10000, `Retry-After HTTP-date (+10s) → ~10000ms (got ${ms})`);
}

console.log('\n## #7 isPotentiallyDestructiveCommand');
for (const cmd of [
  'rm app/page.tsx', 'rm -rf src', 'echo x; rm important.ts', 'sudo rm /etc/x',
  'mv app/layout.tsx /tmp/', 'truncate -s 0 next.config.ts', 'find . -name "*.ts" -delete',
  'find . -exec rm {} \\;', 'ls | xargs rm', 'git rm app/page.tsx', 'git clean -fd', 'dd if=/dev/zero of=x',
]) ok(isPotentiallyDestructiveCommand(cmd) === true, `destructive: ${cmd}`);
for (const cmd of [
  'npm run build', 'npx tsc --noEmit', 'ls -la', 'cat package.json',
  'node scripts/x.mjs', 'npm install', 'grep -r foo src', 'echo "format my disk"', '',
]) ok(isPotentiallyDestructiveCommand(cmd) === false, `safe: ${cmd || '(empty)'}`);

console.log('\n## #20 resolveMaxOutputTokens');
ok(resolveMaxOutputTokens({ defaultParams: { max_tokens: 32768 } }) === 32768, 'endpoint cap honored');
ok(resolveMaxOutputTokens({ defaultParams: {} }) === DEFAULT_MAX_OUTPUT_TOKENS, 'absent → floor (not undefined)');
ok(resolveMaxOutputTokens(null) === DEFAULT_MAX_OUTPUT_TOKENS, 'null endpoint → floor');
ok(resolveMaxOutputTokens({ defaultParams: { max_tokens: 32768 } }, 'd4f', 64000) === 64000, 'override (escalation) wins');
ok(resolveMaxOutputTokens({ defaultParams: { max_tokens: 32768 } }, 'd4f', 0) === 32768, 'zero override ignored');

console.log(fails === 0 ? '\n=== ALL PASSED ===' : `\n=== ${fails} FAILED ===`);
process.exit(fails === 0 ? 0 : 1);
