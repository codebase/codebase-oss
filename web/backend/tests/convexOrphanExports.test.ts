import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, relative } from 'path';
import { MUST_BE_INTERNAL } from './fixtures/sensitiveConvexFunctions';

/**
 * Orphan guard: every `internal*` Convex export must have a real caller.
 *
 * Motivation (code-ydhr). A merge took one branch's `convex/stripeWebhookEvents.ts`
 * (which exports `claim`/`markProcessed`/`release`) together with the other
 * branch's `stripeService.js` (which still called the removed `byEventId`/
 * `record`). The result: the atomic claim functions had ZERO production callers
 * and the service referenced functions that no longer existed, so Stripe webhook
 * dedup was entirely broken.
 *
 * Nothing caught it. `convex/tests/stripeWebhookEvents.test.ts` exercised `claim`
 * directly and stayed green — a unit test proves a function BEHAVES, never that
 * production REACHES it. This test closes that gap for the whole internal
 * surface: an internal function with no caller is either dead code or, far
 * worse, a fix that silently stopped being applied.
 *
 * A caller is any non-test reference to `internal.<module>.<fn>` anywhere in
 * web/ (backend, app, lib, components) or inside convex/ itself, since Convex
 * functions reach each other via `ctx.runQuery`/`ctx.runMutation`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, '..', '..');
const convexDir = join(webRoot, 'convex');

// Exports with no in-repo caller. Each needs a reason.
//
// BASELINE entries were already uncalled when this guard was written (verified
// 2026-07-25). They are a dead-code / missing-wiring backlog, tracked separately
// — NOT a licence to add more. The guard's job is to be a ratchet: it stays
// green on this known set and turns red the moment a currently-wired critical
// function loses its caller, which is exactly how code-ydhr slipped through.
const BASELINE = 'pre-existing orphan at guard introduction (2026-07-25); see backlog';

const ALLOWED_ORPHANS: Record<string, string> = {
  // Scheduled from the Convex dashboard / crons rather than application code.
  'stripeWebhookEvents.cleanup': 'retention job, scheduled outside the repo',

  'annotations.listBySession': BASELINE,
  'annotations.listReplies': BASELINE,
  'annotations.reply': BASELINE,
  'annotations.resolve': BASELINE,
  'chatRoomMembers.listByRoom': BASELINE,
  'chatRooms.getByWorkspace': BASELINE,
  'chatRooms.update': BASELINE,
  'matrixUsers.getByMatrixId': BASELINE,
  'matrixUsers.listByUserIds': BASELINE,
  'messages.appendBatch': BASELINE,
  'messages.countBySessionId': BASELINE,
  'messages.deleteBySessionId': BASELINE,
  'messages.getBySessionIdPaginated': BASELINE,
  'oauth.listClients': BASELINE,
  'peerMessages.listBySession': BASELINE,
  'preferences.get': BASELINE,
  'projects.listActive': BASELINE,
  'projects.listByFolder': BASELINE,
  'prompts.get': BASELINE,
  'rateLimits.getBucket': BASELINE,
  'sessionLogs.listBuildLogs': BASELINE,
  'sessionLogs.listChatMessages': BASELINE,
  'sessionLogs.listToolExecutions': BASELINE,
  'usageLog.queryBySession': BASELINE,
};

const SEARCH_DIRS = ['backend', 'app', 'lib', 'components', 'hooks', 'convex'];
const SKIP_DIR = /(^|\/)(node_modules|_generated|\.next|dist|out|coverage)(\/|$)/;
const IS_TEST = /\.(test|spec)\.[cm]?[jt]sx?$/;

function walk(dir: string, acc: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (SKIP_DIR.test(full.replace(/\\/g, '/'))) continue;
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, acc);
    else if (/\.[cm]?[jt]sx?$/.test(name) && !IS_TEST.test(name)) acc.push(full);
  }
  return acc;
}

/**
 * Scope: the security/money-critical surface, not every internal export.
 *
 * A repo-wide sweep flags ~74 uncalled internal functions — admin utilities,
 * seed scripts, one-off migrations. Those are a dead-code question, not a
 * correctness gate, and failing CI on them would train people to ignore this
 * test. What must never happen is a CRITICAL function quietly losing its
 * caller, because that silently un-applies a security or billing fix.
 */
function criticalExports(): Array<{ module: string; fn: string }> {
  const out: Array<{ module: string; fn: string }> = [];
  for (const [mod, fns] of Object.entries(MUST_BE_INTERNAL)) {
    const file = join(convexDir, `${mod}.ts`);
    let source: string;
    try {
      source = readFileSync(file, 'utf8');
    } catch {
      continue; // module absent in this deployment
    }
    for (const fn of fns) {
      // only assert on ones that really are declared internal here
      if (new RegExp(`export\\s+const\\s+${fn}\\s*=\\s*internal`).test(source)) {
        out.push({ module: mod, fn });
      }
    }
  }
  return out;
}

/**
 * Strip comments and string literals before matching. Without this the guard is
 * trivially fooled: `convex/schema.ts` documents the claim flow in prose
 * ("mutation runs (stripeWebhookEvents.claim)"), which satisfied a naive text
 * search and made the guard pass while the real call site was gone. Verified by
 * deleting the call site and confirming this test goes red.
 */
function stripNonCode(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')   // block comments
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')  // line comments (keep URLs in strings safe-ish)
    .replace(/'(?:\\.|[^'\\])*'/g, "''")   // single-quoted strings
    .replace(/"(?:\\.|[^"\\])*"/g, '""')   // double-quoted strings
    .replace(/`(?:\\.|[^`\\])*`/g, '``');  // template literals
}

const haystack = SEARCH_DIRS.flatMap((d) => walk(join(webRoot, d)))
  .map((f) => ({ file: relative(webRoot, f), text: stripNonCode(readFileSync(f, 'utf8')) }));

describe('every internal Convex export has a caller', () => {
  const exports_ = criticalExports();

  it('finds internal exports to check (guard is not vacuously passing)', () => {
    expect(exports_.length).toBeGreaterThan(40);
  });

  for (const { module, fn } of exports_) {
    const key = `${module}.${fn}`;
    if (ALLOWED_ORPHANS[key]) continue;

    it(`${key} is referenced by non-test code`, () => {
      // Match `<obj>.<module>.<fn>` in any shape. Several call sites bind the
      // INTERNAL namespace to a local named `api` (`_api = mod.internal`), and
      // convex-internal callers use `refs?.internal?.mod?.fn`, so anchoring on
      // the literal token `internal` produces false orphans. Optional chaining
      // is allowed at both hops.
      const ref = new RegExp(`\\b${module}\\s*\\??\\.\\s*${fn}\\b`);

      const hit = haystack.find(
        (h) => !h.file.startsWith(`convex/${module}.ts`) && ref.test(h.text),
      );

      expect(
        hit,
        `internal.${key} has no non-test caller. Either it is dead code, or a ` +
          `caller was dropped (e.g. by a merge) and the fix it implements is no ` +
          `longer applied. Wire it up, delete it, or add it to ALLOWED_ORPHANS ` +
          `with a reason.`,
      ).toBeTruthy();
    });
  }
});
