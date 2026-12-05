export interface CreditBalance {
  creditsRemaining: number;
  planCredits?: number;
  plan: string;
  allowance: number;
  periodEnd: number | null;
}

type RawPlan = { monthlyCredits?: unknown; name?: unknown } | string;

export type RawCreditBalance = {
  allowance?: unknown;
  creditsRemaining?: unknown;
  planCredits?: unknown;
  monthlyCredits?: unknown;
  periodEnd?: unknown;
  plan?: RawPlan;
  planId?: unknown;
  planName?: unknown;
};

export function preferredCreditBalanceSource(
  accountBilling: RawCreditBalance | null | undefined,
  convexBalance: RawCreditBalance | null | undefined,
  creditsData: RawCreditBalance | null | undefined,
): RawCreditBalance | null {
  return accountBilling ?? convexBalance ?? creditsData ?? null;
}

export function normalizeCreditBalanceForDisplay(balance: RawCreditBalance): CreditBalance {
  const plan = typeof balance.plan === 'object' && balance.plan !== null ? balance.plan : undefined;
  const planCredits = firstNumber(balance.planCredits);
  return {
    creditsRemaining: Math.max(0, firstNumber(balance.creditsRemaining) ?? 0),
    ...(planCredits !== undefined ? { planCredits: Math.max(0, planCredits) } : {}),
    plan: firstString(
      balance.planName,
      plan?.name,
      typeof balance.plan === 'string' ? balance.plan : undefined,
      balance.planId,
      'free',
    ),
    allowance: firstNumber(plan?.monthlyCredits, balance.monthlyCredits, balance.allowance) ?? 0,
    periodEnd: normalizePeriodEnd(balance.periodEnd),
  };
}

export function creditUsageForDisplay(balance: CreditBalance, now = Date.now()) {
  if (balance.allowance <= 0) return null;
  const used = Math.max(0, balance.allowance - (balance.planCredits ?? balance.creditsRemaining));
  const pct = Math.min(100, Math.round((100 * used) / balance.allowance));
  const days = balance.periodEnd ? Math.max(0, Math.ceil((balance.periodEnd - now) / 86_400_000)) : null;
  const color = pct < 70 ? '#22c55e' : pct < 90 ? '#f59e0b' : '#ef4444';
  return { used, pct, days, color };
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return undefined;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return 'free';
}

function normalizePeriodEnd(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
