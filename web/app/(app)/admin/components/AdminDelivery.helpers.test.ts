import { describe, it, expect } from 'vitest';
import {
  deployTone,
  domainTone,
  failureRate,
  fmtDeployDuration,
} from './AdminDelivery.helpers';

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;

describe('domainTone', () => {
  const base = { type: 'cname', cnameStatus: 'pending', tlsStatus: null, ageDays: 0 };

  it('leaves auto and slug hostnames alone — they never go through DNS', () => {
    expect(domainTone({ ...base, type: 'auto' })).toEqual({ label: 'auto', tone: 'neutral' });
    expect(domainTone({ ...base, type: 'slug' }).tone).toBe('neutral');
  });

  it('separates a fresh pending domain from one the user abandoned', () => {
    expect(domainTone({ ...base, ageDays: 2 })).toEqual({ label: 'pending', tone: 'info' });
    expect(domainTone({ ...base, ageDays: 9 })).toEqual({
      label: 'pending 9d',
      tone: 'warning',
    });
  });

  it('flags verified-but-no-cert, which serves a TLS error to visitors', () => {
    expect(
      domainTone({ ...base, cnameStatus: 'verified', tlsStatus: 'pending' }),
    ).toEqual({ label: 'TLS pending', tone: 'warning' });
    expect(
      domainTone({ ...base, cnameStatus: 'verified', tlsStatus: 'provisioned' }),
    ).toEqual({ label: 'live', tone: 'positive' });
  });

  it('marks a failed DNS answer as the operator-actionable case', () => {
    expect(domainTone({ ...base, cnameStatus: 'failed' }).tone).toBe('danger');
  });
});

describe('deployTone', () => {
  it('treats a long-running build as suspect rather than healthy', () => {
    expect(deployTone('building', NOW - 5 * 60_000, NOW)).toBe('info');
    expect(deployTone('building', NOW - 2 * HOUR, NOW)).toBe('warning');
  });

  it('reads terminal states directly', () => {
    expect(deployTone('error', NOW, NOW)).toBe('danger');
    expect(deployTone('ready', NOW - 99 * HOUR, NOW)).toBe('positive');
  });
});

describe('failureRate', () => {
  it('returns null rather than 0% when there is nothing to divide by', () => {
    expect(failureRate(0, 0)).toBeNull();
    expect(failureRate(4, 1)).toBe(0.25);
  });
});

describe('fmtDeployDuration', () => {
  it('scales units and dashes an unfinished deploy', () => {
    expect(fmtDeployDuration(null)).toBe('—');
    expect(fmtDeployDuration(800)).toBe('800ms');
    expect(fmtDeployDuration(45_000)).toBe('45.0s');
    expect(fmtDeployDuration(150_000)).toBe('2.5m');
  });
});
