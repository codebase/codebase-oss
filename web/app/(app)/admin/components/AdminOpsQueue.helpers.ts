import type { Tone } from './AdminOps';

export type QueueKey =
  | 'privacy'
  | 'privacyBreaching'
  | 'fraud'
  | 'stuckWebhooks'
  | 'failedDomains'
  | 'failedDeploys'
  | 'expiredCredentials';

export type QueueCounts = Record<QueueKey, number>;

export type QueueItem = {
  key: QueueKey;
  label: string;
  href: string;
  count: number;
  tone: Tone;
  /** Why this queue matters, in the terms that decide whether to act now. */
  note: string;
  atBound: boolean;
  urgency: 'incident' | 'backlog';
};

type Spec = {
  key: QueueKey;
  label: string;
  href: string;
  note: string;
  /** Anything at or above this is red; below it (but non-zero) is amber. */
  criticalAt: number;
  /**
   * `incident` means a single item already has a consequence — a missed legal
   * deadline, a payment in limbo, a dead credential. `backlog` means the
   * queue is only a problem once it grows. Incidents always sort first, so a
   * large backlog can never bury one item that has a clock on it.
   */
  urgency: 'incident' | 'backlog';
};

/**
 * `privacyBreaching` is deliberately its own row rather than a colour on the
 * privacy row: "4 open" and "1 of them is past the statutory deadline" are
 * different decisions, and collapsing them hides the one that has a clock.
 */
const SPECS: Spec[] = [
  {
    key: 'privacyBreaching',
    label: 'DSARs past deadline',
    href: '/admin/privacy',
    note: 'statutory response window already missed',
    criticalAt: 1,
    urgency: 'incident',
  },
  {
    key: 'stuckWebhooks',
    label: 'Stuck payment webhooks',
    href: '/admin/billing',
    note: 'claimed but never applied — a payment event in limbo',
    criticalAt: 1,
    urgency: 'incident',
  },
  {
    key: 'expiredCredentials',
    label: 'Expired credentials',
    href: '/admin/secrets',
    note: 'integrations using these are already failing',
    criticalAt: 1,
    urgency: 'incident',
  },
  {
    key: 'privacy',
    label: 'Open privacy requests',
    href: '/admin/privacy',
    note: 'inside the window, but the clock is running',
    criticalAt: 25,
    urgency: 'backlog',
  },
  {
    key: 'fraud',
    label: 'Fraud flags awaiting review',
    href: '/admin/referrals?tab=fraud',
    note: 'raised hourly by the sweep; nothing acts on them until you do',
    criticalAt: 25,
    urgency: 'backlog',
  },
  {
    key: 'failedDeploys',
    label: 'Failed or wedged deploys (24h)',
    href: '/admin/delivery',
    note: 'errored, or still building after an hour',
    criticalAt: 10,
    urgency: 'backlog',
  },
  {
    key: 'failedDomains',
    label: 'Failed custom domains',
    href: '/admin/delivery',
    note: 'DNS resolved to the wrong target',
    criticalAt: 10,
    urgency: 'backlog',
  },
];

/**
 * Build the display list, most-urgent first. Empty queues are dropped: a wall
 * of zeros trains an operator to stop reading the card, which defeats it.
 */
export function buildQueue(counts: QueueCounts, atBound: QueueKey[] = []): QueueItem[] {
  const bound = new Set(atBound);
  return SPECS.map((spec) => {
    const count = counts[spec.key] ?? 0;
    return {
      key: spec.key,
      label: spec.label,
      href: spec.href,
      count,
      tone: (count >= spec.criticalAt ? 'danger' : 'warning') as Tone,
      note: spec.note,
      atBound: bound.has(spec.key),
      urgency: spec.urgency,
    };
  })
    .filter((item) => item.count > 0)
    .sort((a, b) => {
      // Incidents first, unconditionally. Sorting on count alone would let a
      // 40-item in-window backlog sit above the one DSAR whose legal deadline
      // has already passed — the exact burial this card exists to prevent.
      if (a.urgency !== b.urgency) return a.urgency === 'incident' ? -1 : 1;
      if (a.tone !== b.tone) return a.tone === 'danger' ? -1 : 1;
      return b.count - a.count;
    });
}

/** Total items awaiting a human, excluding the breach subset double-count. */
export function totalPending(counts: QueueCounts): number {
  return (
    (counts.privacy ?? 0) +
    (counts.fraud ?? 0) +
    (counts.stuckWebhooks ?? 0) +
    (counts.failedDomains ?? 0) +
    (counts.failedDeploys ?? 0) +
    (counts.expiredCredentials ?? 0)
  );
}
