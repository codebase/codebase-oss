/**
 * The two build facts the billing evaluator must receive as they happened,
 * not as the caller would like them to have happened.
 */

/**
 * The done event for a build whose model loop was cut off by a platform
 * abort but left files worth validating. It carries the abort's own code so
 * evaluateBuildOutcome sees a salvaged loop, which is only charged when a real
 * build passed — forging `complete` here charged static timeouts as success.
 */
export function salvageDoneEvent(abortCause) {
  return { reason: abortCause?.code || 'build-timeout', salvaged: true };
}

/**
 * Whether the scaffold's build passed for the delivered tree.
 *   true      — the bundler built it, or the repair loop rebuilt it and the
 *               rebuilt tree validated
 *   false     — the bundler failed and no repair made the tree valid
 *   undefined — the scaffold has no build step, so there is no verdict
 */
export function buildSuccessSignal({ bundler, validationResult }) {
  if (!bundler?.buildResult) return undefined;
  if (bundler.buildResult.success === true) return true;
  return validationResult?.valid === true;
}
