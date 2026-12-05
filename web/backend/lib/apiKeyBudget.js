/**
 * Per-API-key spending budgets.
 *
 * Model: a key may carry an owner-set lifetime limit, `budgetCredits`. Every
 * credit debited for a build that key started is added to the key's
 * `creditsSpent` (in the same Convex transaction as the charge). While
 * `creditsSpent < budgetCredits` the key can start builds; once it reaches
 * the limit, builds are refused with 402 `key-budget-exhausted` and a build
 * in flight is stopped. Nothing resets on a schedule — the owner raises or
 * clears the limit to let the agent continue. `null` means no key limit (the
 * account balance still applies).
 *
 * Running builds on one key share what is left: each holds its live credit
 * estimate (see the in-flight reservations below), a new build is refused
 * when the rest cannot fit the smallest build, and a running build is stopped
 * once its estimate passes what the key's other builds leave it.
 *
 * Overshoot: the live check runs on usage events at the 1.5x retail floor,
 * but the authoritative debit lands at build end at the real retail price.
 * The real cost is always charged, so a key can end past its limit by at most
 * the gap between a running build's last live estimate and its final debit —
 * one build's final delta (per build still running when the line is reached).
 * The remaining budget is reported as zero, never negative, and the next
 * build is refused.
 *
 * Direct inference calls on a key (services/inferenceBilling.js) take the
 * same reservation for the length of one call and debit to the key when it
 * finishes, so they can overshoot by at most one call's cost.
 */

// $100k of credits. Above this a "limit" is not a limit, and it keeps the
// value well inside safe-integer range.
export const MAX_KEY_BUDGET_CREDITS = 100_000_000;

// The build loop only knows wholesale cost. Debits charge retail, which is at
// least wholesale × this floor (convex credits RETAIL_FLOOR_MARKUP), so the
// in-flight key check prices at the floor rather than under-counting by a third.
const RETAIL_FLOOR_MARKUP = 1.5;

/** Credits a running build has likely cost the key so far. */
export function estimateKeyCredits(wholesaleUsd) {
  return Math.ceil(Math.round(wholesaleUsd * RETAIL_FLOOR_MARKUP * 1_000_000) / 1000);
}

/**
 * Validate an owner-supplied budget. `undefined` and `null` mean no limit.
 * @returns {{ value: number | null } | { error: string }}
 */
export function parseBudgetCredits(raw) {
  if (raw === undefined || raw === null) return { value: null };
  if (!Number.isInteger(raw) || raw < 0 || raw > MAX_KEY_BUDGET_CREDITS) {
    return { error: `budgetCredits must be a whole number from 0 to ${MAX_KEY_BUDGET_CREDITS}, or null for no limit` };
  }
  return { value: raw };
}

/** Budget, spend, and what is left for a stored key record. */
export function keyBudgetUsage(record) {
  const budgetCredits = Number.isFinite(record?.budgetCredits) ? record.budgetCredits : null;
  const creditsSpent = Math.max(0, Number(record?.creditsSpent) || 0);
  return {
    budgetCredits,
    creditsSpent,
    creditsRemaining: budgetCredits === null ? null : Math.max(0, budgetCredits - creditsSpent),
  };
}

// ─── In-flight reservations ─────────────────────────────────────────────────
//
// SINGLE-BACKEND ASSUMPTION: this ledger lives in process memory. Production
// runs exactly one backend process (app01; app02 serves no backend), so every
// build a key starts is visible here. It is correct per process: with several
// backends each would only see its own builds and a key could overshoot by
// what the others have in flight. Moving to more than one backend means moving
// this ledger somewhere shared (Convex or Redis) first.
//
// Each build a budgeted key starts holds a reservation from preflight until
// the build ends. A reservation holds the build's live credit estimate, never
// less than MIN_KEY_BUILD_CREDITS, until its final debit settles it; from then
// the key's persisted creditsSpent carries that spend and the hold drops to
// zero, so a charge is never counted twice.
//
// The smallest plausible build. The account gate prices a build at no less
// than 50k input + 5k output tokens (convex credits MIN_BUILD_BUDGET); on the
// cheapest paid models (~$0.10 / $0.40 per Mtok wholesale) that is ~$0.007,
// or ~10 credits at the 1.5x retail floor. A key with less than this left, or
// with less than this left beside its running builds, cannot fit a real build.
export const MIN_KEY_BUILD_CREDITS = 10;

/** prefix -> { spentFloor, builds: Set<reservation> } for budgeted keys. */
const keyLedgers = new Map();

function ledgerFor(prefix) {
  let ledger = keyLedgers.get(prefix);
  if (!ledger) {
    // Entries are never dropped: one small record per budgeted key that has
    // built since boot. spentFloor only rises, as creditsSpent itself does.
    ledger = { spentFloor: 0, builds: new Set() };
    keyLedgers.set(prefix, ledger);
  }
  return ledger;
}

function heldCredits(reservation) {
  return reservation.settled ? 0 : Math.max(reservation.estimateCredits, MIN_KEY_BUILD_CREDITS);
}

/** Credits held by this key's running builds, other than `except`. */
export function keyInFlightCredits(prefix, except = null) {
  const ledger = keyLedgers.get(prefix);
  if (!ledger) return 0;
  let held = 0;
  for (const reservation of ledger.builds) {
    if (reservation !== except) held += heldCredits(reservation);
  }
  return held;
}

function budgetDenialReason(budgetCredits, remaining, inFlight) {
  const owner = 'The account owner can raise the limit under Settings → API keys.';
  if (remaining <= 0) return `This API key has used its ${budgetCredits}-credit spending limit. ${owner}`;
  if (remaining < MIN_KEY_BUILD_CREDITS) {
    return `This API key has ${remaining} credits left of its ${budgetCredits}-credit spending limit, less than the smallest build. ${owner}`;
  }
  return `Builds still running on this API key hold the rest of its ${budgetCredits}-credit spending limit `
    + `(${inFlight} credits in flight, ${remaining} left). Retry when they finish. ${owner}`;
}

/**
 * Check a key's budget and, if a build fits, reserve room for it — in one
 * synchronous step, so two simultaneous requests cannot both pass on the same
 * remaining credits. A build is refused when what is left after the key's
 * running builds is below MIN_KEY_BUILD_CREDITS.
 *
 * Returns `{ denial }` (a 402 key-budget-exhausted verdict) or
 * `{ reservation }` (null for OAuth tokens and the static gateway key, which
 * have no prefix and no budget). The caller owns the reservation: it must end
 * in releaseKeyBudget on every path, whether or not the build starts.
 */
export function reserveKeyBudget(record) {
  if (!record?.prefix) return { reservation: null };
  const usage = keyBudgetUsage(record);
  const reservation = {
    prefix: record.prefix,
    ...usage,
    estimateCredits: 0,
    settled: false,
  };
  if (usage.budgetCredits === null) return { reservation };

  const ledger = ledgerFor(record.prefix);
  // A key record read before another build's debit landed is stale by that
  // debit; the ledger already knows the settled total.
  ledger.spentFloor = Math.max(ledger.spentFloor, usage.creditsSpent);
  const creditsSpent = ledger.spentFloor;
  const creditsRemaining = Math.max(0, usage.budgetCredits - creditsSpent);
  const inFlight = keyInFlightCredits(record.prefix);
  if (creditsRemaining - inFlight < MIN_KEY_BUILD_CREDITS) {
    return {
      denial: {
        allowed: false,
        code: 'key-budget-exhausted',
        reason: budgetDenialReason(usage.budgetCredits, creditsRemaining, inFlight),
        keyBudget: {
          prefix: record.prefix,
          budgetCredits: usage.budgetCredits,
          creditsSpent,
          creditsRemaining,
          ...(inFlight > 0 ? { creditsInFlight: inFlight } : {}),
        },
      },
    };
  }
  Object.assign(reservation, { creditsSpent, creditsRemaining });
  ledger.builds.add(reservation);
  return { reservation };
}

/** Record a running build's live credit estimate. Estimates only grow. */
export function noteKeyBuildEstimate(reservation, credits) {
  if (!reservation || reservation.settled || !Number.isFinite(credits)) return;
  reservation.estimateCredits = Math.max(reservation.estimateCredits, credits);
}

/**
 * What this build may still spend, for the live check: the key's remaining
 * budget less what its other running builds hold. May be negative. Null for
 * a key without a limit.
 */
export function keyBudgetForLiveCheck(reservation) {
  if (!reservation?.prefix || reservation.budgetCredits == null) return null;
  const spent = keyLedgers.get(reservation.prefix)?.spentFloor ?? reservation.creditsSpent;
  return {
    budgetCredits: reservation.budgetCredits,
    creditsRemaining: Math.max(0, reservation.budgetCredits - spent)
      - keyInFlightCredits(reservation.prefix, reservation),
  };
}

/**
 * The build's final debit landed: the key's persisted spend now carries it,
 * so the estimate stops counting. `keyCreditsSpent` is the key's new total
 * from convex credits.debitCredits, when the debit was attributed to it.
 */
export function settleKeyBudget(reservation, keyCreditsSpent) {
  if (!reservation) return;
  reservation.settled = true;
  if (reservation.budgetCredits == null || !Number.isFinite(keyCreditsSpent)) return;
  const ledger = ledgerFor(reservation.prefix);
  ledger.spentFloor = Math.max(ledger.spentFloor, keyCreditsSpent);
}

/** Count a build against the key. A usage counter only — never blocks a build. */
export async function recordKeyBuild(prefix) {
  try {
    const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
    const recordBuild = mod.internal?.apiKeys?.recordBuild;
    if (!recordBuild) return;
    // Loaded lazily so the pure budget helpers above stay dependency-free for
    // the build loop that imports them.
    const { convexMutation } = await import('./convexClient.js');
    await convexMutation(recordBuild, { prefix });
  } catch {
    // Build count is reporting; the spend itself is attributed at debit time.
  }
}

/**
 * Mark the session's next build as started by this key, so the in-flight
 * check and the final debit both see it. Returns the reservation so the
 * caller can release it when that build ends — a later browser follow-up
 * on the same session must not bill the key.
 */
export function bindKeyBudgetToBuild(session, reservation) {
  session.apiKeyBudget = reservation || null;
  if (reservation) void recordKeyBuild(reservation.prefix);
  return reservation || null;
}

/**
 * End a reservation: drop its hold and unbind it from the session. Safe to
 * call more than once, and with no session for a build that never started.
 */
export function releaseKeyBudget(session, reservation) {
  if (!reservation) return;
  keyLedgers.get(reservation.prefix)?.builds.delete(reservation);
  if (session && session.apiKeyBudget === reservation) session.apiKeyBudget = null;
}
