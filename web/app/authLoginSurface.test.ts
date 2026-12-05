import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// /login is the only sign-in/sign-up surface; the guarantees the old
// sign-up page carried now have to hold here.
const loginSource = fs.readFileSync(
  path.join(process.cwd(), 'app/(app)/login/page.tsx'),
  'utf8',
);

describe('login surface', () => {
  it('uses OAuth admission without a parallel password identity system', () => {
    expect(loginSource).toContain('OAuthButtons');
    expect(loginSource).not.toContain('appwrite');
    expect(loginSource).not.toContain('PasswordInput');
    expect(loginSource).not.toMatch(/type=["'](?:email|password)["']/);
  });

  it('requires a server-side invite claim before showing OAuth in invite-only mode', () => {
    expect(loginSource).toContain("fetch('/api/invites/status'");
    expect(loginSource).toContain('<InviteCodeGate');
    expect(loginSource).toMatch(/isInviteOnly && \(/);
  });

  it('only follows same-origin redirect paths after sign-in', () => {
    expect(loginSource).toContain("searchParams?.get('redirect')");
    expect(loginSource).toMatch(/safeReturnPath\(requestedRedirect,/);
    expect(loginSource).toMatch(/redirectPath=\{isOAuth \? window\.location\.href : \(redirect \|\| '\/workspace'\)\}/);
  });

  it('explains sign-in and invite failures instead of dropping them', () => {
    expect(loginSource).toContain("describeAuthFailure(searchParams?.get('error'), searchParams?.get('invite'))");
    expect(loginSource).toContain('role="alert"');
  });

  it('does not prefetch noncritical auth and legal routes during startup', () => {
    expect(loginSource.match(/prefetch=\{false\}/g)).toHaveLength(2);
  });
});
