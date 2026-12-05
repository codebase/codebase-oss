import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { BUDGET_OPTIONS, DEFAULT_BUDGET, budgetCreditsFor, connectUrl, safeRedirect } from './consent';

const request = { redirect_uri: 'https://claude.ai/api/mcp/auth_callback' };

describe('connector consent helpers', () => {
  it('forwards only the OAuth authorization parameters to the backend', () => {
    const search = new URLSearchParams({
      response_type: 'code', client_id: 'mcp_x', redirect_uri: request.redirect_uri, code_challenge: 'c',
      code_challenge_method: 'S256', state: 's&t', resource: 'https://codebase.design/api/mcp', extra: 'nope',
    });
    const url = new URL(connectUrl('https://codebase.design/api/', search));
    expect(url.pathname).toBe('/api/oauth/connect');
    expect(url.searchParams.get('state')).toBe('s&t');
    expect(url.searchParams.get('client_id')).toBe('mcp_x');
    expect(url.searchParams.has('extra')).toBe(false);
  });

  it('follows only redirects back to the registered redirect_uri', () => {
    expect(safeRedirect(`${request.redirect_uri}?code=abc&state=s`, request)).toContain('code=abc');
    expect(safeRedirect('https://evil.example/api/mcp/auth_callback?code=abc', request)).toBeNull();
    expect(safeRedirect('https://claude.ai/elsewhere?code=abc', request)).toBeNull();
    expect(safeRedirect('javascript:alert(1)', request)).toBeNull();
    expect(safeRedirect(undefined, request)).toBeNull();
  });

  it('turns the chosen spending limit into credits', () => {
    expect(BUDGET_OPTIONS.map((o) => o.value)).toContain(DEFAULT_BUDGET);
    expect(budgetCreditsFor('20000')).toBe(20_000);
    expect(budgetCreditsFor('none')).toBeNull();
  });
});

describe('consent page', () => {
  const source = readFileSync(path.join(__dirname, 'page.tsx'), 'utf8');

  it('names the client and the redirect host, and asks to approve or deny', () => {
    expect(source).toContain('info.client_name');
    expect(source).toContain('info.redirect_host');
    expect(source).toContain('info.permissions');
    expect(source).toMatch(/>\s*Approve\s*</);
    expect(source).toMatch(/>\s*Deny\s*</);
  });

  it('sends the consent token with the decision and sends signed-out owners to log in', () => {
    expect(source).toContain('consent_token: info.consent_token');
    expect(source).toContain('/login?redirect=');
    expect(source).toContain('window.location.pathname');
  });
});
