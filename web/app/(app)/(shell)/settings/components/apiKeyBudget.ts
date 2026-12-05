/**
 * Display and input rules for an API key's spending limit.
 *
 * The limit is a lifetime credit total the owner sets per key. Every credit
 * charged for a build the key started counts against it; at the limit the
 * key's builds are refused (and a running one is stopped) until the owner
 * raises it. Blank means no key limit — the account balance still applies.
 */

/** Mirrors the backend cap (web/backend/lib/apiKeyBudget.js). */
export const MAX_KEY_BUDGET_CREDITS = 100_000_000;

export type KeyBudgetFields = {
  budgetCredits?: number | null;
  creditsSpent?: number;
  creditsRemaining?: number | null;
};

export type KeyBudgetState = 'unlimited' | 'ok' | 'low' | 'exhausted';

export function parseBudgetInput(raw: string): { value: number | null } | { error: string } {
  const trimmed = raw.trim().replace(/,/g, '');
  if (!trimmed) return { value: null };
  if (!/^\d+$/.test(trimmed)) {
    return { error: 'Enter a whole number of credits, or leave blank for no limit.' };
  }
  const value = Number(trimmed);
  if (value > MAX_KEY_BUDGET_CREDITS) {
    return { error: `The limit can be at most ${MAX_KEY_BUDGET_CREDITS.toLocaleString('en-US')} credits.` };
  }
  return { value };
}

export function keyBudgetState(key: KeyBudgetFields): KeyBudgetState {
  const budget = key.budgetCredits;
  if (budget === null || budget === undefined) return 'unlimited';
  const remaining = key.creditsRemaining ?? Math.max(0, budget - (key.creditsSpent ?? 0));
  if (remaining <= 0) return 'exhausted';
  return remaining <= budget * 0.1 ? 'low' : 'ok';
}

export function keyUsageSummary(key: KeyBudgetFields): string {
  const spent = (key.creditsSpent ?? 0).toLocaleString('en-US');
  if (key.budgetCredits === null || key.budgetCredits === undefined) return `${spent} credits · no limit`;
  return `${spent} of ${key.budgetCredits.toLocaleString('en-US')} credits`;
}
