import { afterEach, describe, expect, it } from 'vitest';
import { evaluateServerEnv, validateServerEnv } from './envValidation';

const CRITICAL = {
  AUTH_SECRET: 'x'.repeat(32),
  NEXT_PUBLIC_CONVEX_URL: 'http://127.0.0.1:3232',
  NEXTAUTH_URL: 'http://localhost:3000',
  GOOGLE_CLIENT_ID: 'gid',
  GOOGLE_CLIENT_SECRET: 'gsecret',
};

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

function setOnly(vars: Record<string, string>) {
  for (const k of [
    'AUTH_SECRET', 'NEXTAUTH_SECRET', 'NEXT_PUBLIC_CONVEX_URL', 'NEXTAUTH_URL', 'AUTH_URL',
    'NEXT_PUBLIC_APP_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GITHUB_CLIENT_ID',
    'GITHUB_CLIENT_SECRET', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET',
    'NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID', 'BASE_RPC_URL',
  ]) {
    delete process.env[k];
  }
  Object.assign(process.env, vars);
}

describe('boot env validation (B13)', () => {
  it('passes when all critical vars are present', () => {
    setOnly(CRITICAL);
    expect(evaluateServerEnv().ok).toBe(true);
  });

  it('flags a missing auth secret as critical', () => {
    const { AUTH_SECRET, ...rest } = CRITICAL;
    setOnly(rest);
    const r = evaluateServerEnv();
    expect(r.ok).toBe(false);
    expect(r.missingCritical.map((c) => c.key)).toContain('AUTH_SECRET');
  });

  it('flags a missing Convex URL as critical', () => {
    const { NEXT_PUBLIC_CONVEX_URL, ...rest } = CRITICAL;
    setOnly(rest);
    expect(evaluateServerEnv().missingCritical.map((c) => c.key)).toContain('NEXT_PUBLIC_CONVEX_URL');
  });

  it('flags when no sign-in method is configured', () => {
    setOnly({
      AUTH_SECRET: CRITICAL.AUTH_SECRET,
      NEXT_PUBLIC_CONVEX_URL: CRITICAL.NEXT_PUBLIC_CONVEX_URL,
      NEXTAUTH_URL: CRITICAL.NEXTAUTH_URL,
    });
    expect(evaluateServerEnv().missingCritical.map((c) => c.key)).toContain('SIGN_IN_METHOD');
  });

  it('throws in production when a critical var is missing (fail-loud boot)', () => {
    const { AUTH_SECRET, ...rest } = CRITICAL;
    setOnly(rest);
    expect(() => validateServerEnv(true)).toThrow(/missing required environment variables/);
  });

  it('does NOT throw in non-production, only warns', () => {
    const { AUTH_SECRET, ...rest } = CRITICAL;
    setOnly(rest);
    expect(() => validateServerEnv(false)).not.toThrow();
  });
});
