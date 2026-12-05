import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_DIR = path.resolve(__dirname, '..');

describe('public sign-in entry points', () => {
  it('offers the same social providers and preserves checkout context', () => {
    const login = readFileSync(path.join(WEB_DIR, 'app/(app)/login/page.tsx'), 'utf8');
    const oauthButtons = readFileSync(path.join(WEB_DIR, 'components/auth/OAuthButtons.tsx'), 'utf8');

    expect(login).toContain('<OAuthButtons');
    expect(oauthButtons).toContain('Continue with Google');
    expect(oauthButtons).toContain('Continue with GitHub');
    expect(oauthButtons).toContain('Continue with Discord');
    expect(oauthButtons).toContain('getProviders()');
    expect(login).toContain('Your plan and billing cycle are saved.');
    expect(login).toMatch(/starter: 'Indie'/);
    expect(login).toMatch(/builder: 'Builder'/);
    expect(login).toMatch(/pro: 'Pro'/);
    expect(login).toMatch(/teams: 'Teams'/);
  });

  it('links the sign-in agreement to both legal documents', () => {
    const login = readFileSync(path.join(WEB_DIR, 'app/(app)/login/page.tsx'), 'utf8');

    expect(login).toMatch(/href="\/terms"/);
    expect(login).toMatch(/href="\/privacy"/);
    expect(login.match(/prefetch=\{false\}/g)).toHaveLength(2);
  });
});
