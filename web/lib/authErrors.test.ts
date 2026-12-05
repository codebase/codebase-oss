import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeAuthFailure, inviteFailurePath, loginForwardPath } from './authErrors';

describe('inviteFailurePath', () => {
  it('sends admission failures to /login, which exists', () => {
    expect(inviteFailurePath('invite_used', '/workspace?x=1')).toBe(
      '/login?invite=invite_used&redirect=%2Fworkspace%3Fx%3D1',
    );
  });

  it('collapses unknown reasons and drops off-site return paths', () => {
    expect(inviteFailurePath('weird', '//evil.example')).toBe('/login?invite=admission_unavailable');
  });

  it('is what the NextAuth signIn callback uses, with errors routed through /sign-in', () => {
    const source = readFileSync(join(__dirname, 'auth.ts'), 'utf8');
    expect(source).toContain("from './authErrors'");
    expect(source).not.toContain('/sign-up');
    expect(source).toMatch(/error:\s*'\/sign-in'/);
  });

  it('routes unverified provider emails to an explained failure', () => {
    expect(inviteFailurePath('email_unverified')).toBe('/login?invite=email_unverified');
    expect(describeAuthFailure(null, 'email_unverified')).toMatch(/verify/i);
    const source = readFileSync(join(__dirname, 'auth.ts'), 'utf8');
    expect(source).toContain('isOAuthEmailVerified(');
    expect(source).toContain("inviteFailurePath('email_unverified'");
  });
});

describe('loginForwardPath', () => {
  it('forwards redirect, error and invite to /login', () => {
    expect(loginForwardPath({ redirect: '/projects', error: 'AccessDenied', invite: 'invite_required' })).toBe(
      '/login?redirect=%2Fprojects&error=AccessDenied&invite=invite_required',
    );
  });

  it('drops unsafe or unknown values', () => {
    expect(loginForwardPath({ redirect: 'https://evil.example', error: '<script>', invite: 'nope' })).toBe('/login');
    expect(loginForwardPath({ redirect: ['/a', '/b'] })).toBe('/login?redirect=%2Fa');
  });
});

describe('describeAuthFailure', () => {
  it('explains known NextAuth codes and falls back for unknown ones', () => {
    expect(describeAuthFailure('OAuthAccountNotLinked', null)).toMatch(/different sign-in method/);
    expect(describeAuthFailure('Configuration', null)).toMatch(/temporarily unavailable/);
    expect(describeAuthFailure('Unheard', null)).toBe('Sign-in did not complete. Please try again.');
  });

  it('prefers invite state over a generic error', () => {
    expect(describeAuthFailure('AccessDenied', 'invite_used')).toMatch(/already been used/);
    expect(describeAuthFailure(null, 'bogus')).toMatch(/could not finish creating/);
    expect(describeAuthFailure(null, null)).toBeNull();
  });
});
