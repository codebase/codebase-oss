import { describe, it, expect, vi } from 'vitest';
import {
  formatRate,
  rateBadgeColor,
  outcomeColor,
  outcomeLabel,
  formatRelativeTime,
  formatDollars,
  formatTokens,
  toCsv,
  sparklinePoints,
  volumeBars,
  formatDeltaPp,
  buildShareUrl,
  makeRowComparator,
  wilsonInterval,
  isLowSignal,
  fetchWithRetry,
  LOW_SIGNAL_MIN_TOTAL,
} from './BuildSuccessDashboard.helpers';

describe('formatRate', () => {
  it('returns em dash when total is zero', () => {
    expect(formatRate(0, 0)).toBe('—');
  });

  it('formats to one decimal percent', () => {
    expect(formatRate(0.753, 100)).toBe('75.3%');
    expect(formatRate(1, 10)).toBe('100.0%');
    expect(formatRate(0, 10)).toBe('0.0%');
  });
});

describe('rateBadgeColor', () => {
  it('uses gray when there is no data', () => {
    expect(rateBadgeColor(0, 0)).toBe('gray');
  });

  it('walks the thresholds', () => {
    expect(rateBadgeColor(0.8, 10)).toBe('green');
    expect(rateBadgeColor(0.75, 10)).toBe('green');
    expect(rateBadgeColor(0.6, 10)).toBe('yellow');
    expect(rateBadgeColor(0.5, 10)).toBe('yellow');
    expect(rateBadgeColor(0.49, 10)).toBe('red');
    expect(rateBadgeColor(0, 10)).toBe('red');
  });
});

describe('outcomeColor + outcomeLabel', () => {
  it('distinguishes every known outcome', () => {
    const known = ['success', 'qa_failed', 'failed', 'rolled_back', 'aborted'];
    const colors = new Set(known.map(outcomeColor));
    expect(colors.size).toBe(known.length);
    const labels = new Set(known.map(outcomeLabel));
    expect(labels.size).toBe(known.length);
  });

  it('falls back gracefully for unknown outcomes', () => {
    expect(outcomeColor('quantum_error')).toBeTruthy();
    expect(outcomeLabel('quantum_error')).toBe('quantum_error');
  });
});

describe('formatRelativeTime', () => {
  const NOW = 1_800_000_000_000;

  it('reports "just now" within a few seconds', () => {
    expect(formatRelativeTime(NOW - 2_000, NOW)).toBe('just now');
  });

  it('walks second, minute, hour, day units', () => {
    expect(formatRelativeTime(NOW - 12_000, NOW)).toBe('12s ago');
    expect(formatRelativeTime(NOW - 5 * 60_000, NOW)).toBe('5m ago');
    expect(formatRelativeTime(NOW - 3 * 3_600_000, NOW)).toBe('3h ago');
    expect(formatRelativeTime(NOW - 2 * 86_400_000, NOW)).toBe('2d ago');
  });

  it('clamps negative deltas to "just now" so clock skew does not throw', () => {
    expect(formatRelativeTime(NOW + 5_000, NOW)).toBe('just now');
  });

  it('switches to an absolute date past a week', () => {
    const out = formatRelativeTime(NOW - 30 * 86_400_000, NOW);
    expect(out).not.toMatch(/ago$/);
    expect(out.length).toBeGreaterThan(0);
  });
});

describe('toCsv', () => {
  it('returns only a header row when there is no data', () => {
    const out = toCsv([], [{ key: 'model', header: 'model' }]);
    expect(out).toBe('model');
  });

  it('emits header and body rows', () => {
    const out = toCsv(
      [{ model: 'sonnet', rate: 0.5 }],
      [
        { key: 'model', header: 'model' },
        { key: 'rate', header: 'rate' },
      ],
    );
    expect(out).toBe('model,rate\nsonnet,0.5');
  });

  it('quotes values containing commas, quotes, or newlines', () => {
    const out = toCsv(
      [{ name: 'has,comma' }, { name: 'has "quote"' }, { name: 'has\nnewline' }],
      [{ key: 'name', header: 'name' }],
    );
    expect(out).toContain('"has,comma"');
    expect(out).toContain('"has ""quote"""');
    expect(out).toContain('"has\nnewline"');
  });

  it('treats null and undefined as empty cells', () => {
    const out = toCsv(
      [{ a: null, b: undefined }],
      [
        { key: 'a', header: 'a' },
        { key: 'b', header: 'b' },
      ],
    );
    expect(out).toBe('a,b\n,');
  });
});

describe('sparklinePoints', () => {
  it('flags empty for an empty series', () => {
    expect(sparklinePoints([], 100, 20).empty).toBe(true);
  });

  it('flags empty when every day has zero builds', () => {
    const zeros = Array.from({ length: 5 }, () => ({ total: 0, rate: 0 }));
    expect(sparklinePoints(zeros, 100, 20).empty).toBe(true);
  });

  it('emits N coordinate pairs spanning the width', () => {
    const series = [
      { total: 10, rate: 1 },
      { total: 10, rate: 0.5 },
      { total: 10, rate: 0 },
    ];
    const { points, empty } = sparklinePoints(series, 100, 20, 0);
    expect(empty).toBe(false);
    const pairs = points.split(' ');
    expect(pairs).toHaveLength(3);
    const xs = pairs.map((p) => Number(p.split(',')[0]));
    expect(xs[0]).toBe(0);
    expect(xs[xs.length - 1]).toBe(100);
    // Highest rate should sit at the top (smallest y); zero rate at baseline.
    const ys = pairs.map((p) => Number(p.split(',')[1]));
    expect(ys[0]).toBeLessThan(ys[2]!);
  });

  it('treats a zero-build day as the baseline even when total=0 paired with rate!=0', () => {
    const series = [
      { total: 0, rate: 0.9 },
      { total: 10, rate: 1 },
    ];
    const { points } = sparklinePoints(series, 100, 20, 0);
    const pairs = points.split(' ').map((p) => p.split(',').map(Number));
    // Zero-build day plots at the baseline (max y), not at 0.9 height.
    expect(pairs[0]![1]).toBeGreaterThan(pairs[1]![1]!);
  });
});

describe('volumeBars', () => {
  it('returns an empty array when every day has zero builds', () => {
    expect(volumeBars([{ total: 0 }, { total: 0 }], 100, 20)).toEqual([]);
  });

  it('scales bar heights against the window max', () => {
    const bars = volumeBars(
      [{ total: 10 }, { total: 5 }, { total: 2 }],
      100,
      40,
      0,
    );
    expect(bars).toHaveLength(3);
    expect(bars[0]!.h).toBeGreaterThan(bars[1]!.h);
    expect(bars[1]!.h).toBeGreaterThan(bars[2]!.h);
    // Tallest bar should touch the top of the inner rect (within a pixel).
    expect(bars[0]!.y).toBeCloseTo(0, 0);
  });

  it('produces non-overlapping, in-order x positions', () => {
    const bars = volumeBars(
      [{ total: 3 }, { total: 3 }, { total: 3 }, { total: 3 }],
      120,
      20,
      0,
    );
    const xs = bars.map((b) => b.x);
    const sorted = [...xs].sort((a, b) => a - b);
    expect(xs).toEqual(sorted);
    for (let i = 1; i < bars.length; i += 1) {
      expect(bars[i]!.x).toBeGreaterThanOrEqual(bars[i - 1]!.x + bars[i - 1]!.w);
    }
  });
});

describe('formatDeltaPp', () => {
  it('returns unknown for null/undefined/NaN', () => {
    for (const v of [null, undefined, NaN, Infinity]) {
      const out = formatDeltaPp(v);
      expect(out.sign).toBe('unknown');
      expect(out.label).toBe('—');
    }
  });

  it('flags near-zero deltas as flat', () => {
    expect(formatDeltaPp(0).sign).toBe('flat');
    expect(formatDeltaPp(0.04).sign).toBe('flat');
    expect(formatDeltaPp(-0.04).sign).toBe('flat');
  });

  it('formats positive deltas with a + and up sign', () => {
    const out = formatDeltaPp(3.2);
    expect(out.sign).toBe('up');
    expect(out.label.startsWith('+')).toBe(true);
    expect(out.label).toContain('pp');
  });

  it('formats negative deltas with a unicode minus and down sign', () => {
    const out = formatDeltaPp(-12.7);
    expect(out.sign).toBe('down');
    expect(out.label.startsWith('−')).toBe(true);
  });

  it('drops the decimal once the delta exceeds ten points', () => {
    expect(formatDeltaPp(12.3).label).toBe('+12pp');
  });
});

describe('formatDollars', () => {
  it('returns em dash for null / undefined / NaN', () => {
    expect(formatDollars(null)).toBe('—');
    expect(formatDollars(undefined)).toBe('—');
    expect(formatDollars(NaN)).toBe('—');
  });

  it('converts microdollars to USD with 2 decimals under $100', () => {
    expect(formatDollars(12_500_000)).toBe('$12.50');
    expect(formatDollars(99_999_999)).toBe('$100.00');
  });

  it('drops decimals for $100+ by default', () => {
    expect(formatDollars(100_000_000)).toBe('$100');
    expect(formatDollars(2_500_000_000)).toBe('$2,500');
  });

  it('honors explicit fractionDigits', () => {
    expect(formatDollars(12_345_678, { fractionDigits: 4 })).toBe('$12.3457');
  });
});

describe('formatTokens', () => {
  it('returns em dash for null', () => {
    expect(formatTokens(null)).toBe('—');
  });

  it('prints raw numbers under 1k', () => {
    expect(formatTokens(999)).toBe('999');
  });

  it('uses k / M / B suffixes at the thousand breakpoints', () => {
    expect(formatTokens(12_500)).toBe('12.5k');
    expect(formatTokens(3_400_000)).toBe('3.4M');
    expect(formatTokens(1_200_000_000)).toBe('1.2B');
  });
});

describe('buildShareUrl', () => {
  const origin = 'https://example.com';
  const path = '/admin/build-success';

  it('returns a bare URL when no state is provided', () => {
    expect(buildShareUrl(origin, path, {})).toBe(`${origin}${path}`);
  });

  it('omits window=7d (the default) from the URL', () => {
    expect(buildShareUrl(origin, path, { window: '7d' })).toBe(`${origin}${path}`);
  });

  it('serializes every provided field', () => {
    const url = buildShareUrl(origin, path, {
      window: '30d',
      model: 'sonnet',
      template: 'next',
      compare: true,
    });
    expect(url).toContain('window=30d');
    expect(url).toContain('model=sonnet');
    expect(url).toContain('template=next');
    expect(url).toContain('compare=1');
  });

  it('only encodes excludeQa when it is explicitly false (non-default)', () => {
    expect(buildShareUrl(origin, path, { excludeQa: true })).toBe(
      `${origin}${path}`,
    );
    expect(buildShareUrl(origin, path, { excludeQa: false })).toContain(
      'excludeQa=0',
    );
  });
});

describe('wilsonInterval', () => {
  it('returns null when total is zero', () => {
    expect(wilsonInterval(0, 0)).toBeNull();
  });

  it('clamps to [0,1]', () => {
    const ci = wilsonInterval(0, 5)!;
    expect(ci.lower).toBeGreaterThanOrEqual(0);
    expect(ci.upper).toBeLessThanOrEqual(1);
  });

  it('narrows as n grows for the same rate', () => {
    const small = wilsonInterval(8, 10)!;
    const large = wilsonInterval(800, 1000)!;
    expect(large.halfWidth).toBeLessThan(small.halfWidth);
  });

  it('roughly matches the textbook example 100/100', () => {
    // At 100% with n=100 the 95% Wilson lower bound is ~96.4%.
    const ci = wilsonInterval(100, 100)!;
    expect(ci.upper).toBeCloseTo(1, 2);
    expect(ci.lower).toBeGreaterThan(0.96);
    expect(ci.lower).toBeLessThan(0.98);
  });
});

describe('isLowSignal', () => {
  it('flags anything below the minimum-N floor', () => {
    expect(isLowSignal(1, 1)).toBe(true);
    expect(isLowSignal(LOW_SIGNAL_MIN_TOTAL - 1, LOW_SIGNAL_MIN_TOTAL - 1)).toBe(true);
  });

  it('flags wide CIs even above the floor', () => {
    // 50% with n=10 → half-width ~0.27, well above the 0.1 threshold.
    expect(isLowSignal(5, 10)).toBe(true);
  });

  it('accepts precise high-volume rates as signal', () => {
    expect(isLowSignal(900, 1000)).toBe(false);
  });
});

describe('fetchWithRetry', () => {
  it('returns the first 2xx response without retrying', async () => {
    const fn = vi.fn().mockResolvedValue(new Response('ok', { status: 200 }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fn as unknown as typeof fetch;
    try {
      const res = await fetchWithRetry('/test', {}, { attempts: 3, baseDelayMs: 1 });
      expect(res.status).toBe(200);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('retries on 503 and returns once it succeeds', async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(new Response('err', { status: 503 }))
      .mockResolvedValueOnce(new Response('err', { status: 503 }))
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fn as unknown as typeof fetch;
    try {
      const res = await fetchWithRetry('/test', {}, { attempts: 3, baseDelayMs: 1 });
      expect(res.status).toBe(200);
      expect(fn).toHaveBeenCalledTimes(3);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns a non-retriable response without retrying', async () => {
    const fn = vi.fn().mockResolvedValue(new Response('nope', { status: 400 }));
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fn as unknown as typeof fetch;
    try {
      const res = await fetchWithRetry('/test', {}, { attempts: 3, baseDelayMs: 1 });
      expect(res.status).toBe(400);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('rethrows abort errors immediately without retrying', async () => {
    const controller = new AbortController();
    controller.abort();
    const fn = vi.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fn as unknown as typeof fetch;
    try {
      await expect(
        fetchWithRetry('/test', { signal: controller.signal }, { attempts: 3 }),
      ).rejects.toThrow();
      expect(fn).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('makeRowComparator', () => {
  type Row = { name: string; total: number };
  const rows: Row[] = [
    { name: 'beta', total: 5 },
    { name: 'alpha', total: 20 },
    { name: 'gamma', total: 10 },
  ];

  it('sorts numeric columns descending', () => {
    const sorted = [...rows].sort(makeRowComparator<Row>('total', 'desc'));
    expect(sorted.map((r) => r.total)).toEqual([20, 10, 5]);
  });

  it('sorts numeric columns ascending', () => {
    const sorted = [...rows].sort(makeRowComparator<Row>('total', 'asc'));
    expect(sorted.map((r) => r.total)).toEqual([5, 10, 20]);
  });

  it('sorts string columns via locale compare', () => {
    const sorted = [...rows].sort(makeRowComparator<Row>('name', 'asc'));
    expect(sorted.map((r) => r.name)).toEqual(['alpha', 'beta', 'gamma']);
  });
});
