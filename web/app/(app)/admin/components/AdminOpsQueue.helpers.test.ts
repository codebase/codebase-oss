import { describe, it, expect } from 'vitest';
import { buildQueue, totalPending, type QueueCounts } from './AdminOpsQueue.helpers';

const EMPTY: QueueCounts = {
  privacy: 0,
  privacyBreaching: 0,
  fraud: 0,
  stuckWebhooks: 0,
  failedDomains: 0,
  failedDeploys: 0,
  expiredCredentials: 0,
};

describe('buildQueue', () => {
  it('renders nothing when every queue is empty — no wall of zeros to tune out', () => {
    expect(buildQueue(EMPTY)).toEqual([]);
  });

  it('drops empty queues but keeps every non-empty one', () => {
    // Same urgency and same tone, so the deeper queue leads.
    const items = buildQueue({ ...EMPTY, fraud: 3, failedDeploys: 1 });
    expect(items.map((i) => i.key)).toEqual(['fraud', 'failedDeploys']);
  });

  it('puts anything with a hard consequence above a mere backlog', () => {
    // One breached DSAR outranks 40 in-window ones: the first has a missed
    // legal deadline, the second is just a queue. Count must not reorder them.
    const items = buildQueue({ ...EMPTY, privacy: 40, privacyBreaching: 1 });
    expect(items.map((i) => i.key)).toEqual(['privacyBreaching', 'privacy']);
    expect(items[0]?.urgency).toBe('incident');
    expect(items[1]?.urgency).toBe('backlog');
  });

  it('keeps an incident on top even when a backlog is also critical', () => {
    // Both are red here; urgency, not colour, has to break the tie.
    const items = buildQueue({ ...EMPTY, fraud: 300, stuckWebhooks: 1 });
    expect(items.map((i) => i.key)).toEqual(['stuckWebhooks', 'fraud']);
    expect(items[0]?.tone).toBe('danger');
    expect(items[1]?.tone).toBe('danger');
  });

  it('escalates a routine queue to danger once it is genuinely backed up', () => {
    expect(buildQueue({ ...EMPTY, fraud: 24 })[0]?.tone).toBe('warning');
    expect(buildQueue({ ...EMPTY, fraud: 25 })[0]?.tone).toBe('danger');
  });

  it('sorts by size within a severity tier', () => {
    const items = buildQueue({ ...EMPTY, stuckWebhooks: 2, expiredCredentials: 9 });
    expect(items.map((i) => i.key)).toEqual(['expiredCredentials', 'stuckWebhooks']);
  });

  it('marks a queue that filled its read bound so the count reads as a floor', () => {
    expect(buildQueue({ ...EMPTY, fraud: 500 }, ['fraud'])[0]?.atBound).toBe(true);
    expect(buildQueue({ ...EMPTY, fraud: 500 })[0]?.atBound).toBe(false);
  });

  it('points every row at a page that exists', () => {
    const all: QueueCounts = {
      privacy: 1, privacyBreaching: 1, fraud: 1,
      stuckWebhooks: 1, failedDomains: 1, failedDeploys: 1, expiredCredentials: 1,
    };
    const routes = new Set([
      '/admin/privacy', '/admin/referrals',
      '/admin/billing', '/admin/delivery', '/admin/secrets',
    ]);
    const items = buildQueue(all);
    expect(items).toHaveLength(7);
    // A row may deep-link to a tab (?tab=fraud); the page is the part that
    // has to exist.
    for (const item of items) expect(routes.has(item.href.split('?')[0]!)).toBe(true);
  });
});

describe('totalPending', () => {
  it('excludes the breaching subset so DSARs are not counted twice', () => {
    expect(totalPending({ ...EMPTY, privacy: 4, privacyBreaching: 3 })).toBe(4);
  });

  it('sums every distinct queue', () => {
    expect(
      totalPending({
        privacy: 1, privacyBreaching: 1, fraud: 2,
        stuckWebhooks: 4, failedDomains: 5, failedDeploys: 6, expiredCredentials: 7,
      }),
    ).toBe(25);
  });
});
