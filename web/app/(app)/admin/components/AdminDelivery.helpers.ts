import type { Tone } from './AdminOps';

/**
 * Domain health as an operator reads it. A custom domain sitting pending for
 * days means the user never set the CNAME — that is a support ticket, not an
 * outage. Failed means we tried and the DNS answer was wrong.
 */
export function domainTone(
  domain: { type: string; cnameStatus: string | null; tlsStatus: string | null; ageDays: number },
): { label: string; tone: Tone } {
  if (domain.type !== 'cname') return { label: domain.type, tone: 'neutral' };
  if (domain.cnameStatus === 'failed') return { label: 'DNS failed', tone: 'danger' };
  if (domain.cnameStatus === 'pending') {
    return domain.ageDays >= 7
      ? { label: `pending ${domain.ageDays}d`, tone: 'warning' }
      : { label: 'pending', tone: 'info' };
  }
  if (domain.cnameStatus === 'verified' && domain.tlsStatus !== 'provisioned') {
    return { label: `TLS ${domain.tlsStatus ?? 'pending'}`, tone: 'warning' };
  }
  if (domain.cnameStatus === 'verified') return { label: 'live', tone: 'positive' };
  return { label: 'unknown', tone: 'neutral' };
}

export function deployTone(status: string, createdAt: number, now = Date.now()): Tone {
  if (status === 'error') return 'danger';
  if (status === 'ready') return 'positive';
  // In-flight past an hour is not in flight.
  if (now - createdAt > 60 * 60_000) return 'warning';
  return 'info';
}

export function fmtDeployDuration(ms: number | null): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60_000).toFixed(1)}m`;
}

/** Failure rate is only meaningful once there is something to divide by. */
export function failureRate(total: number, error: number): number | null {
  if (total <= 0) return null;
  return error / total;
}
