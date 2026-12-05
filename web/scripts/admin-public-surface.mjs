#!/usr/bin/env node
/**
 * Audit every PUBLIC function under convex/admin/ for an auth guard.
 *
 * Why this is a separate gate from the test suite: `convex-test` does not
 * simulate the public/internal routing boundary. It will invoke an
 * `internalQuery` exactly as happily as a `query`, so a function exported with
 * the wrong wrapper is invisible to every test we can write against the
 * harness. That is precisely how `admin/levers:checkBuildGate` shipped — a
 * public query taking `userId` as an argument and returning whether that
 * account was banned or suspended, along with the free-text reason an operator
 * had written, to anyone who asked.
 *
 * The rule this enforces: a function exported as `query`/`mutation`/`action`
 * from convex/admin/ must either call requireAdmin/requireFounder (or their
 * *Actor variants), or be on
 * the allowlist below with a stated reason. Adding to the allowlist is a
 * deliberate act that shows up in review; forgetting a guard is not.
 *
 * Usage (from web/):  node scripts/admin-public-surface.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ADMIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'convex', 'admin');

/**
 * Functions that are public on purpose. Each needs a reason that says why
 * exposing it to an anonymous caller is safe.
 */
const INTENTIONALLY_PUBLIC = new Map([
  ['auth.ts:me', 'Derives the caller from the token and returns only their own role; returns null for non-operators, so it cannot be used to probe anyone else.'],
  ['auth.ts:anyFounder', 'Returns a single boolean used to show the first-run bootstrap button. The existence of a founder is not sensitive; assignRole enforces the actual rule.'],
  ['plans.ts:listPublic', 'Feeds the public /pricing page. Visible-flagged rows only.'],
  ['pricingConfig.ts:getPublic', 'Feeds the public /pricing hero and promo copy.'],
  ['pricingConfig.ts:faqListPublic', 'Feeds the public /pricing FAQ.'],
]);

const WRAPPER = /^\s*(query|mutation|action|internalQuery|internalMutation|internalAction)\s*\(/;

const findings = [];
let publicCount = 0;

for (const file of readdirSync(ADMIN_DIR).filter((f) => f.endsWith('.ts'))) {
  const src = readFileSync(join(ADMIN_DIR, file), 'utf8');
  // Each exported const starts a block that runs until the next one.
  const blocks = src.split(/\nexport const /).slice(1);
  for (const block of blocks) {
    const name = block.slice(0, block.indexOf('=')).trim();
    const afterEquals = block.slice(block.indexOf('=') + 1);
    const wrapper = afterEquals.match(WRAPPER)?.[1];
    if (!wrapper) continue; // not a Convex function (helper const, type, etc.)
    if (wrapper.startsWith('internal')) continue; // not routable from a client

    publicCount += 1;
    const id = `${file}:${name}`;
    // requireAdminActor / requireFounderActor are the same gate plus the
    // verified externalId for audit attribution (convex/admin/auth.ts).
    const guarded = /\brequire(Admin|Founder)(Actor)?\s*\(/.test(block);
    if (guarded) continue;
    if (INTENTIONALLY_PUBLIC.has(id)) continue;

    // Surface the args so a reviewer can see whether it takes a subject id —
    // the shape that turns a missing guard into an IDOR rather than a leak of
    // aggregate data.
    const args = afterEquals.match(/args:\s*\{([^}]*)\}/)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
    findings.push({ id, args });
  }
}

console.log(`public admin functions: ${publicCount}`);
console.log(`intentionally public (allowlisted): ${INTENTIONALLY_PUBLIC.size}`);
console.log(`unguarded and not allowlisted: ${findings.length}`);

for (const f of findings) {
  console.log(`\n  UNGUARDED  ${f.id}`);
  if (f.args) console.log(`             args: ${f.args}`);
  if (/userId|externalId|targetId/.test(f.args)) {
    console.log('             ^ takes a subject id — an anonymous caller could pass any value');
  }
}

if (findings.length > 0) {
  console.log('\nAdd requireAdmin/requireFounder, make it internal, or allowlist it with a reason.');
  process.exit(1);
}
console.log('\nOK — every public admin function is guarded or allowlisted.');
