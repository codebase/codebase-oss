// @ts-check
/**
 * codebase:check runner — the one implementation behind every scaffold's
 * `.codebase/codebase-check.mjs`. The stub in each scaffold imports this file
 * (copied to `.codebase/check/` when a project is created) and the project's
 * manifest says which rules run: `check.rules: [{ id, options? }]`, each `id`
 * naming `./rules/<id>.mjs`. The manifest-integrity rule always runs first,
 * because it is what verifies the manifest the rule list comes from.
 *
 * CONTRACT — the build engine depends on every line of this:
 *   - findings are `{ code, message, file?, hint? }` in `errors|warnings|hints`
 *   - result is `{ tool: 'codebase:check', scaffoldId, ok, strict, counts, errors, warnings, hints }`
 *     with `ok === (counts.errors === 0)`
 *   - text mode prints `[codebase:check] <id>: …`, one `ERROR|WARN|HINT <code> <file>: <message>`
 *     line per finding, then `CODEBASE_CHECK_RESULT=<one-line JSON>` as the last
 *     thing on its own line (the governor parses exactly that line)
 *   - `--json` prints only the pretty-printed result
 *   - exit code is 1 iff there are errors, 0 otherwise
 *
 * Strict mode (`CODEBASE_CHECK_STRICT=1`, set by the build sandbox): a warning
 * a rule marks `strictError: true` is promoted to an error before the result is
 * built, so `ok`, `counts.errors` and the exit code all agree. No rule marks one
 * yet; `strict` is echoed in the result either way.
 *
 * A rule that throws is reported as the error `check-rule-crashed` rather than
 * killing the process, so the marker line is always printed and the failure is
 * loud instead of silent.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext } from './lib.mjs';
import manifestIntegrity from './rules/manifest-integrity.mjs';

const RULE_ID_RE = /^[a-z0-9-]+$/;

/**
 * @param {object} input
 * @param {string | URL} input.root     project root (directory holding .codebase/)
 * @param {string[]} [input.argv]       CLI arguments (`--json`)
 * @param {NodeJS.ProcessEnv} [input.env]
 * @param {(line: string) => void} [input.print]
 * @returns {Promise<{ result: object, exitCode: number }>}
 */
export async function run({ root, argv = [], env = process.env, print = console.log }) {
  const rootDir = path.resolve(root instanceof URL ? fileURLToPath(root) : root);
  const jsonOnly = argv.includes('--json');
  const strict = env.CODEBASE_CHECK_STRICT === '1';

  const ctx = createContext(rootDir);
  ctx.manifest = ctx.readJson('.codebase/scaffold-manifest.json') || {};
  ctx.scaffoldId = ctx.manifest.scaffoldId || path.basename(rootDir);

  await runRule(ctx, 'manifest-integrity', manifestIntegrity, {});

  const declared = Array.isArray(ctx.manifest.check?.rules) ? ctx.manifest.check.rules : [];
  for (const entry of declared) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    if (typeof id !== 'string' || !RULE_ID_RE.test(id)) {
      ctx.error('invalid-check-rule', `check.rules entry ${JSON.stringify(entry)} has no valid rule id.`, '.codebase/scaffold-manifest.json');
      continue;
    }
    let mod;
    try {
      mod = await import(new URL(`./rules/${id}.mjs`, import.meta.url).href);
    } catch (err) {
      ctx.error('missing-check-rule', `Rule "${id}" could not be loaded: ${/** @type {Error} */ (err).message}`, `.codebase/check/rules/${id}.mjs`);
      continue;
    }
    const options = typeof entry === 'object' && entry?.options && typeof entry.options === 'object' ? entry.options : {};
    await runRule(ctx, id, mod.default, options);
  }

  const { errors, warnings, hints } = ctx.findings;
  if (strict) {
    for (let index = warnings.length - 1; index >= 0; index -= 1) {
      if (!warnings[index].strictError) continue;
      const { strictError: _promoted, ...finding } = warnings[index];
      warnings.splice(index, 1);
      errors.push(finding);
    }
  }
  for (const finding of warnings) delete finding.strictError;

  const result = {
    tool: 'codebase:check',
    scaffoldId: ctx.scaffoldId,
    ok: errors.length === 0,
    strict,
    counts: { errors: errors.length, warnings: warnings.length, hints: hints.length },
    errors,
    warnings,
    hints,
  };

  if (jsonOnly) {
    print(JSON.stringify(result, null, 2));
  } else {
    print(`[codebase:check] ${ctx.scaffoldId}: ${errors.length} error(s), ${warnings.length} warning(s), ${hints.length} hint(s)`);
    for (const item of errors) print(`ERROR ${item.code}${item.file ? ` ${item.file}` : ''}: ${item.message}`);
    for (const item of warnings) print(`WARN ${item.code}${item.file ? ` ${item.file}` : ''}: ${item.message}`);
    for (const item of hints) print(`HINT ${item.code}${item.file ? ` ${item.file}` : ''}: ${item.message}`);
    print(`CODEBASE_CHECK_RESULT=${JSON.stringify(result)}`);
  }

  return { result, exitCode: errors.length > 0 ? 1 : 0 };
}

/**
 * @param {import('./lib.mjs').CheckContext} ctx
 * @param {string} id
 * @param {unknown} rule
 * @param {object} options
 */
async function runRule(ctx, id, rule, options) {
  if (typeof rule !== 'function') {
    ctx.error('invalid-check-rule', `Rule "${id}" does not export a default function.`, `.codebase/check/rules/${id}.mjs`);
    return;
  }
  try {
    await rule(ctx, options);
  } catch (err) {
    ctx.error('check-rule-crashed', `Rule "${id}" threw: ${/** @type {Error} */ (err)?.message || err}`, `.codebase/check/rules/${id}.mjs`);
  }
}
