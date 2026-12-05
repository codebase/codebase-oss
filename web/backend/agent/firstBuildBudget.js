/**
 * First-build budget.
 *
 * The model loop is the user's wait on a first build. Production first builds
 * on the in-house default model (2026-09-29 → 10-02) wrote 10–16 distinct
 * files and 2,100–3,900 lines, ran 7–15 minutes, and most ended only because
 * the wrap-up policy asked them to stop. "Ship a complete product" set no
 * ceiling. This budget does: the first-build scope section quotes it to the
 * model, and the wrap-up policy's file budget is derived from it so the
 * prompt and the enforcement never disagree.
 *
 * Env overrides (read per build, so operators can tune without a deploy):
 *   FIRST_BUILD_FILE_BUDGET   distinct files the model should write (default 12)
 *   FIRST_BUILD_LINE_BUDGET   total lines across those files (default 1500)
 */

export const FIRST_BUILD_BUDGET_DEFAULTS = Object.freeze({ files: 12, lines: 1500 });

function positiveInt(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** @returns {{ files: number, lines: number }} */
export function resolveFirstBuildBudget(env = process.env) {
  return {
    files: positiveInt(env, 'FIRST_BUILD_FILE_BUDGET', FIRST_BUILD_BUDGET_DEFAULTS.files),
    lines: positiveInt(env, 'FIRST_BUILD_LINE_BUDGET', FIRST_BUILD_BUDGET_DEFAULTS.lines),
  };
}

/**
 * The wrap-up policy's distinct-file budget for a first build: 50% headroom
 * over what the prompt asked for, so a model that runs a little past the
 * budget gets the soft "finish now" nudge rather than being cut off at it.
 */
export function wrapUpFileBudgetFor({ files }) {
  return Math.max(files + 1, Math.ceil(files * 1.5));
}
