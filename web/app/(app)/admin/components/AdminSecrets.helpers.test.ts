import { describe, it, expect } from 'vitest';
import {
  auditActionTone,
  credentialTone,
  projectSecretTone,
} from './AdminSecrets.helpers';

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

describe('credentialTone', () => {
  it('reads expiry before rotation age — an expired credential is already broken', () => {
    expect(
      credentialTone({ expiresAt: NOW - DAY, lastRotatedAt: NOW }, NOW),
    ).toEqual({ label: 'expired', tone: 'danger' });
    // Expired outranks stale even when both are true.
    expect(
      credentialTone({ expiresAt: NOW - DAY, lastRotatedAt: NOW - 400 * DAY }, NOW).label,
    ).toBe('expired');
  });

  it('warns inside the 30-day expiry window', () => {
    expect(credentialTone({ expiresAt: NOW + 10 * DAY, lastRotatedAt: NOW }, NOW).tone).toBe(
      'warning',
    );
    expect(credentialTone({ expiresAt: NOW + 60 * DAY, lastRotatedAt: NOW }, NOW).tone).toBe(
      'positive',
    );
  });

  it('flags a credential unrotated past the policy window', () => {
    expect(credentialTone({ expiresAt: null, lastRotatedAt: NOW - 181 * DAY }, NOW)).toEqual({
      label: '181d since rotation',
      tone: 'warning',
    });
    expect(credentialTone({ expiresAt: null, lastRotatedAt: NOW - 90 * DAY }, NOW).tone).toBe(
      'positive',
    );
  });
});

describe('auditActionTone', () => {
  it('separates destructive actions from routine reads', () => {
    expect(auditActionTone('revoked')).toBe('danger');
    expect(auditActionTone('deleted')).toBe('danger');
    expect(auditActionTone('rotated')).toBe('warning');
    expect(auditActionTone('scope_changed')).toBe('warning');
    expect(auditActionTone('accessed')).toBe('info');
    expect(auditActionTone('created')).toBe('neutral');
  });
});

describe('projectSecretTone', () => {
  it('only raises the flag when production-scoped values exist', () => {
    expect(projectSecretTone(0)).toBe('neutral');
    expect(projectSecretTone(1)).toBe('warning');
  });
});
