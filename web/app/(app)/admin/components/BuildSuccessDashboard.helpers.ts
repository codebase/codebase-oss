/**
 * Pure helpers for the Build Success dashboard. Kept in a separate module so
 * vitest can exercise them without pulling in Mantine / Next context.
 */

export function formatRate(rate: number, total: number): string {
  if (total === 0) return '—';
  return `${(rate * 100).toFixed(1)}%`;
}

// Money from microdollars. The API ships costs in microdollars so all math
// can stay in integers; the UI only needs to format at the boundary. Guards
// null/undefined because cost-per-success is null when there are no
// successes, and rendering NaN/Infinity would be a worse bug than an em dash.
export function formatDollars(
  microdollars: number | null | undefined,
  opts: { fractionDigits?: number } = {},
): string {
  if (microdollars === null || microdollars === undefined || !Number.isFinite(microdollars)) {
    return '—';
  }
  const dollars = microdollars / 1_000_000;
  const digits = opts.fractionDigits ?? (Math.abs(dollars) >= 100 ? 0 : 2);
  return dollars.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

// Compact integer formatter for token counts — 1.2M reads better than
// 1,234,567 in a narrow column.
export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs < 1000) return String(n);
  if (abs < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  if (abs < 1_000_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  return `${(n / 1_000_000_000).toFixed(1)}B`;
}

export function rateBadgeColor(rate: number, total: number): string {
  if (total === 0) return 'gray';
  if (rate >= 0.75) return 'green';
  if (rate >= 0.5) return 'yellow';
  return 'red';
}

// Color mapping for outcome chips. Unknown outcomes fall back to gray so a new
// upstream category doesn't crash rendering — ops still see a labeled slice.
export function outcomeColor(outcome: string): string {
  switch (outcome) {
    case 'success':
      return '#22c55e';
    case 'qa_failed':
      return '#f59e0b';
    case 'failed':
      return '#ef4444';
    case 'rolled_back':
      return '#a855f7';
    case 'aborted':
      return '#6b7280';
    default:
      return '#475569';
  }
}

export function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case 'success':
      return 'Success';
    case 'qa_failed':
      return 'QA failed';
    case 'failed':
      return 'Failed';
    case 'rolled_back':
      return 'Rolled back';
    case 'aborted':
      return 'Aborted';
    default:
      return outcome;
  }
}

// Short human delta — "just now", "12s ago", "5m ago", "3h ago", "2d ago".
// Anything further than a day gets the absolute date so the scale stays
// legible without extra units.
export function formatRelativeTime(fromMs: number, nowMs: number): string {
  const diffMs = Math.max(0, nowMs - fromMs);
  const s = Math.floor(diffMs / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(fromMs).toLocaleDateString();
}

// Minimal RFC 4180 CSV encoder — enough for a single flat table copy/paste
// into a spreadsheet. Values that contain comma/quote/newline are quoted and
// internal quotes are doubled. Numbers/booleans stringify directly.
export function toCsv(
  rows: Array<Record<string, string | number | boolean | null | undefined>>,
  columns: Array<{ key: string; header: string }>,
): string {
  const escape = (raw: unknown): string => {
    if (raw === null || raw === undefined) return '';
    const s = String(raw);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const header = columns.map((c) => escape(c.header)).join(',');
  const body = rows
    .map((row) => columns.map((c) => escape(row[c.key])).join(','))
    .join('\n');
  return body.length > 0 ? `${header}\n${body}` : header;
}

// Build a sparkline polyline out of a daily series. Returns an SVG points
// string plus the scaling ranges the caller needs for axes / tooltips.
export function sparklinePoints(
  series: ReadonlyArray<{ rate: number; total: number }>,
  width: number,
  height: number,
  pad = 2,
): { points: string; empty: boolean } {
  if (series.length === 0) return { points: '', empty: true };
  const anyData = series.some((p) => p.total > 0);
  if (!anyData) return { points: '', empty: true };
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const denom = Math.max(1, series.length - 1);
  const pts = series.map((p, i) => {
    // Days with zero builds plot at the baseline so the line doesn't spike to
    // 0% and make a healthy window look unstable.
    const rate = p.total === 0 ? 0 : p.rate;
    const x = pad + (i / denom) * innerW;
    const y = pad + innerH - rate * innerH;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  return { points: pts.join(' '), empty: false };
}

// Place each daily bucket as an <rect>-ready bar. Height is proportional to
// the day's build count versus the max in the window so sparse weeks don't
// vanish next to busy ones. Callers pass the absolute max separately so all
// series in one chart share scale.
export function volumeBars(
  series: ReadonlyArray<{ total: number }>,
  width: number,
  height: number,
  pad = 2,
): Array<{ x: number; y: number; w: number; h: number }> {
  if (series.length === 0) return [];
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  const max = series.reduce((acc, p) => Math.max(acc, p.total), 0);
  if (max === 0) return [];
  const gap = 1;
  const slot = innerW / series.length;
  const barW = Math.max(1, slot - gap);
  return series.map((p, i) => {
    const h = (p.total / max) * innerH;
    return {
      x: pad + i * slot + (slot - barW) / 2,
      y: pad + innerH - h,
      w: barW,
      h,
    };
  });
}

// Signed percentage-point delta formatter for "rate change since prior period".
// Null input → em dash so the UI renders something stable when comparison is
// disabled or one side has no data. Non-finite guards the divide-by-zero the
// aggregator already nulls out, but belt-and-suspenders.
export function formatDeltaPp(deltaPp: number | null | undefined): {
  label: string;
  sign: 'up' | 'down' | 'flat' | 'unknown';
} {
  if (deltaPp === null || deltaPp === undefined || !Number.isFinite(deltaPp)) {
    return { label: '—', sign: 'unknown' };
  }
  const abs = Math.abs(deltaPp);
  if (abs < 0.05) return { label: '±0pp', sign: 'flat' };
  const rounded = abs.toFixed(abs < 10 ? 1 : 0);
  const sign = deltaPp > 0 ? 'up' : 'down';
  const prefix = deltaPp > 0 ? '+' : '−';
  return { label: `${prefix}${rounded}pp`, sign };
}

// Build a shareable URL for the current dashboard view. `pathname` and `origin`
// are injected so the helper stays pure and testable.
export function buildShareUrl(
  origin: string,
  pathname: string,
  state: {
    window?: string | null;
    model?: string | null;
    template?: string | null;
    compare?: boolean | null;
    /** Defaults to true in the UI, so only encode the non-default false value. */
    excludeQa?: boolean;
  },
): string {
  const params = new URLSearchParams();
  if (state.window && state.window !== '7d') params.set('window', state.window);
  if (state.model) params.set('model', state.model);
  if (state.template) params.set('template', state.template);
  if (state.compare) params.set('compare', '1');
  if (state.excludeQa === false) params.set('excludeQa', '0');
  const qs = params.toString();
  return qs ? `${origin}${pathname}?${qs}` : `${origin}${pathname}`;
}

// Small comparator generator for sortable tables. Returns a fresh comparator
// every call so the UI doesn't have to thread stale closures through state.
export type SortDirection = 'asc' | 'desc';
export function makeRowComparator<T>(
  key: keyof T,
  direction: SortDirection,
): (a: T, b: T) => number {
  return (a, b) => {
    const av = a[key];
    const bv = b[key];
    if (typeof av === 'number' && typeof bv === 'number') {
      return direction === 'asc' ? av - bv : bv - av;
    }
    const as = String(av ?? '');
    const bs = String(bv ?? '');
    return direction === 'asc' ? as.localeCompare(bs) : bs.localeCompare(as);
  };
}

// Wilson 95% confidence interval for a binomial proportion. Preferred over
// normal-approximation (a.k.a. Wald) because it behaves sensibly at the 0/1
// boundaries and for small n — exactly the regime where a per-template rate
// sits. Returns the full interval; the UI decides whether to display the
// half-width, the margin of error, or a low-signal flag.
//
// Reference: Wilson, E. B. (1927). https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval
export function wilsonInterval(
  succeeded: number,
  total: number,
  z = 1.96,
): { lower: number; upper: number; halfWidth: number } | null {
  if (total <= 0) return null;
  const p = succeeded / total;
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = (p + z2 / (2 * total)) / denom;
  const margin =
    (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom;
  return {
    lower: Math.max(0, center - margin),
    upper: Math.min(1, center + margin),
    halfWidth: margin,
  };
}

// A row is "low signal" when its confidence interval is wide enough that
// the observed rate could easily be on either side of the target gate.
// 10pp half-width is a practical threshold: 80% with ±10pp covers
// everything from 70%→90%, which is too much to act on.
export const LOW_SIGNAL_HALF_WIDTH = 0.1;
export const LOW_SIGNAL_MIN_TOTAL = 10;

export function isLowSignal(succeeded: number, total: number): boolean {
  if (total < LOW_SIGNAL_MIN_TOTAL) return true;
  const ci = wilsonInterval(succeeded, total);
  if (!ci) return true;
  return ci.halfWidth > LOW_SIGNAL_HALF_WIDTH;
}

// Retry wrapper with exponential backoff. Retries only on network-layer
// failures (fetch rejections) and retriable HTTP codes (408/429/5xx). Any
// other response is returned to the caller as-is. Abort signals from the
// caller short-circuit the whole retry loop.
export async function fetchWithRetry(
  input: RequestInfo,
  init: RequestInit = {},
  opts: { attempts?: number; baseDelayMs?: number } = {},
): Promise<Response> {
  const attempts = Math.max(1, opts.attempts ?? 3);
  const base = Math.max(50, opts.baseDelayMs ?? 300);
  const signal = init.signal ?? undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const res = await fetch(input, init);
      if (
        attempt < attempts - 1 &&
        (res.status === 408 || res.status === 429 || (res.status >= 500 && res.status < 600))
      ) {
        await delayWithAbort(base * 2 ** attempt, signal);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if ((err as Error)?.name === 'AbortError') throw err;
      if (attempt >= attempts - 1) break;
      await delayWithAbort(base * 2 ** attempt, signal);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Request failed');
}

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
