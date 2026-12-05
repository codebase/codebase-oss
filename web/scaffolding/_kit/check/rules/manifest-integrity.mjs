// @ts-check
/**
 * manifest-integrity — the harness itself is intact. Always run first by the
 * runner (it is not listed in check.rules): the manifest exists, the check
 * entry exists, every non-glob entry file is present, and package.json still
 * exposes the codebase:check script the platform invokes.
 */
import { hasGlob } from '../lib.mjs';

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function manifestIntegrity(ctx) {
  if (!ctx.exists('.codebase/scaffold-manifest.json')) {
    ctx.error('missing-manifest', 'Missing .codebase/scaffold-manifest.json.', '.codebase/scaffold-manifest.json');
  }
  if (!ctx.exists('.codebase/codebase-check.mjs')) {
    ctx.error('missing-codebase-check', 'Missing .codebase/codebase-check.mjs.', '.codebase/codebase-check.mjs');
  }

  if (Array.isArray(ctx.manifest.entryFiles)) {
    for (const file of ctx.manifest.entryFiles) {
      if (typeof file !== 'string' || hasGlob(file)) continue;
      if (!ctx.exists(file)) {
        ctx.error('missing-entry-file', `Required scaffold file is missing: ${file}`, file);
      }
    }
  }

  const pkg = ctx.readJson('package.json');
  if (!pkg) {
    ctx.error('missing-package-json', 'package.json is missing, so npm run codebase:check cannot run.', 'package.json');
    return;
  }
  if (pkg.scripts?.['codebase:check'] !== 'node .codebase/codebase-check.mjs') {
    ctx.error(
      'missing-codebase-check-script',
      'package.json must expose "codebase:check": "node .codebase/codebase-check.mjs".',
      'package.json',
    );
  }
}
