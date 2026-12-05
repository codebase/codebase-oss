/**
 * Pure helper that maps the signals collected during a build turn into
 * the outcome category the billing path needs:
 *
 *   outcome     — audit label written to usageLog.buildOutcome
 *   consumeTurn — whether the build is charged: its credits are debited
 *                 (true) or waived because the output failed QA (false)
 *
 * Exactly one place decides success; every terminal branch in the
 * processor calls this with whatever signals it has. Keeping the decision
 * pure means it is trivially testable and the "can we charge this build?"
 * question has one answer.
 *
 * Reference: .settings/features/feature-workspace-turns.md §4
 */

/**
 * @param {object} signals
 * @param {boolean} [signals.aborted]       Build was aborted by the user
 * @param {Error}   [signals.error]         Build threw a non-abort error
 * @param {object}  [signals.repair]        Return value of validateAndRepair
 * @param {boolean} [signals.repair.rolledBack] Repair loop rolled back
 * @param {boolean} [signals.buildSuccess]  npm run build exited 0
 * @param {boolean} [signals.qaReady]       Validator produced ok:true
 * @param {number}  [signals.fileCount]     Files written during this turn
 * @param {boolean} [signals.partial]       First build builds and previews, but
 *   some browser quality checks stayed unresolved after repair. Delivered with
 *   notes — not a failure — yet not the QA-passing build a charge requires.
 * @param {string}  [signals.doneReason]    Agent loop's terminal reason
 *   ('complete' = clean finish; 'stuck_repetition' / 'max_turns' /
 *   'governor_*' / 'stuck_*' = the loop was forcibly halted mid-build).
 * @returns {{ outcome: string, consumeTurn: boolean }}
 */

/**
 * The only terminal reasons that represent a build the model actually
 * finished. Anything else means it was cut off — by the turn cap, the
 * repetition guard, a governor stop, or a stuck-thinking watchdog — and the
 * output is partial. Such a build is NOT a success and is not charged, even
 * when no error was thrown and qa defaulted ready (the no-build-scaffold case
 * that let `stuck_repetition` masquerade as success).
 */
const CLEAN_DONE_REASONS = new Set(['complete']);

/**
 * Two meters, two questions (launch T0.6):
 *   consumeTurn   — does this build decrement a plan TURN pool? Only a
 *                   delivered, QA-passing build does. "Broken output is on
 *                   us" — platform failures never cost a turn.
 *   chargeMetered — are the provider tokens actually consumed billed as
 *                   metered credits? Yes for success, and yes when the USER
 *                   cancelled: cancelling at 95% and repeating forever used
 *                   to be entirely free while tokens were really spent.
 *                   Platform aborts (timeouts, the runaway-budget cap,
 *                   crashes, rollbacks) stay free.
 */
// key-budget-exhausted is the account owner's own limit stopping their
// agent's build. Its tokens were spent on the owner's behalf; leaving the
// stop free would also mean the key's spend never reaches its limit.
const USER_ABORT_CODES = new Set(['user-cancelled', 'key-budget-exhausted']);

export function evaluateBuildOutcome(signals = {}) {
  if (signals.aborted) {
    const userInitiated = USER_ABORT_CODES.has(signals.abortCode);
    return { outcome: 'aborted', consumeTurn: false, chargeMetered: userInitiated };
  }
  if (signals.error)   return { outcome: 'failed', consumeTurn: false, chargeMetered: false };
  if (signals.repair?.rolledBack) return { outcome: 'rolled_back', consumeTurn: false, chargeMetered: false };
  if (signals.fileCount === 0) return { outcome: 'incomplete', consumeTurn: false, chargeMetered: false };
  if (signals.buildSuccess === false) return { outcome: 'qa_failed', consumeTurn: false, chargeMetered: false };
  if (signals.qaReady === false)      return { outcome: 'qa_failed', consumeTurn: false, chargeMetered: false };
  // Billing is unchanged from when these builds were reported as qa_failed:
  // only a QA-passing build is charged. The label is what changed.
  if (signals.partial) return { outcome: 'success_with_notes', consumeTurn: false, chargeMetered: false };
  if (signals.doneReason && !CLEAN_DONE_REASONS.has(signals.doneReason)) {
    // Salvage: the model was force-stopped (it looped past a good state — e.g.
    // the governor's repeat-file-touch / stuck_repetition guard), but it had
    // ALREADY produced a real, passing build. That app is deliverable — don't
    // report a working, QA-passing app as a failure just because the model
    // over-edited. Require an EXPLICIT buildSuccess (not the no-build-scaffold
    // qaReady default) so a genuinely-partial loop can't masquerade as success.
    if (signals.buildSuccess === true) {
      return { outcome: 'success', consumeTurn: true, chargeMetered: true };
    }
    return { outcome: 'incomplete', consumeTurn: false, chargeMetered: false };
  }
  return { outcome: 'success', consumeTurn: true, chargeMetered: true };
}
