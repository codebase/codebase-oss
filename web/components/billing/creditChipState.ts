import type { CreditBalance } from '@/components/layout/userMenuUsage';
import { CREDITS_PER_AUTO_BUILD, approxBuilds } from '@/app/(app)/pricing/_lib/config';

export type CreditChipTone = 'ok' | 'low' | 'empty';

export interface CreditChipState {
  /** Short label, e.g. "1,840 cr · ~13 builds". */
  label: string;
  /** What to say on hover / to screen readers. */
  detail: string;
  tone: CreditChipTone;
}

const LOW_CREDIT_FRACTION = 0.15;

/**
 * Derive what the balance chip shows from a normalized balance. Pure, so the
 * pressure thresholds are testable without rendering.
 *
 * Credits are the only currency (audit §4). The chip shows the balance and
 * about how many Codebase Auto builds it covers; the legacy turn-pool fields
 * on CreditBalance are ignored.
 */
export function creditChipState(balance: CreditBalance): CreditChipState {
  const credits = Math.max(0, balance.creditsRemaining);
  const builds = approxBuilds(credits);

  const empty = credits <= 0;
  const low = !empty && (
    credits < CREDITS_PER_AUTO_BUILD
    || (balance.allowance > 0 && credits / balance.allowance <= LOW_CREDIT_FRACTION)
  );
  const tone: CreditChipTone = empty ? 'empty' : low ? 'low' : 'ok';

  const creditsText = credits.toLocaleString('en-US');
  const buildsText = `~${builds.toLocaleString('en-US')} ${builds === 1 ? 'build' : 'builds'}`;
  const planName = balance.plan.charAt(0).toUpperCase() + balance.plan.slice(1);
  const detail = tone === 'empty'
    ? `${planName} plan — no credits left. Upgrade or top up to keep building.`
    : tone === 'low'
      ? `${planName} plan — running low. ${creditsText} credits left, about ${buildsText.slice(1)}.`
      : `${planName} plan — ${creditsText} credits left, about ${buildsText.slice(1)}.`;

  return { label: `${creditsText} cr · ${buildsText}`, detail, tone };
}
