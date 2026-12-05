import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import robots from './robots';

describe('robots', () => {
  const originalVercelEnv = process.env.NEXT_PUBLIC_VERCEL_ENV;
  const originalVercelEnvServer = process.env.VERCEL_ENV;
  const originalCodebaseEnv = process.env.NEXT_PUBLIC_CODEBASE_ENV;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalBase = process.env.NEXT_PUBLIC_BASE_URL;
  const originalChatEnabled = process.env.NEXT_PUBLIC_MATRIX_CHAT_ENABLED;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_CODEBASE_ENV;
    delete process.env.NEXT_PUBLIC_VERCEL_ENV;
    delete process.env.VERCEL_ENV;
    delete process.env.NEXT_PUBLIC_MATRIX_CHAT_ENABLED;
    process.env.NEXT_PUBLIC_BASE_URL = 'https://codebase.design';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = originalVercelEnv;
    process.env.VERCEL_ENV = originalVercelEnvServer;
    process.env.NEXT_PUBLIC_CODEBASE_ENV = originalCodebaseEnv;
    (process.env as Record<string, string | undefined>).NODE_ENV = originalNodeEnv;
    process.env.NEXT_PUBLIC_BASE_URL = originalBase;
    process.env.NEXT_PUBLIC_MATRIX_CHAT_ENABLED = originalChatEnabled;
  });

  it('disallows everything on non-production environments', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
    const r = robots();
    // Single rule, full disallow.
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    expect(rules).toHaveLength(1);
    expect(rules[0]?.userAgent).toBe('*');
    const disallow = rules[0]?.disallow;
    if (Array.isArray(disallow)) {
      expect(disallow).toEqual(['/']);
    } else {
      expect(disallow).toBe('/');
    }
  });

  it('allows marketing routes on production', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const wildcard = rules.find((rule) => rule.userAgent === '*');
    expect(wildcard).toBeDefined();
    expect(wildcard?.allow).toContain('/');
    expect(wildcard?.allow).toContain('/ai-website-builder');
    expect(wildcard?.allow).toContain('/ai-app-builder');
    expect(wildcard?.allow).toContain('/changelog');
    expect(wildcard?.allow).toContain('/waitlist');
    expect(wildcard?.allow).toContain('/pricing');
    expect(wildcard?.allow).toContain('/downloads');
    expect(wildcard?.allow).toContain('/frameworks');
    expect(wildcard?.allow).toContain('/skills');
    expect(wildcard?.allow).toContain('/referrals');
    expect(wildcard?.allow).toContain('/security');
    expect(wildcard?.allow).toContain('/terms');
    expect(wildcard?.allow).toContain('/privacy');
    expect(wildcard?.allow).toContain('/dpa');
  });

  it('treats the canonical self-hosted production build as production', () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const wildcard = rules.find((rule) => rule.userAgent === '*');
    expect(wildcard?.allow).toContain('/');
  });

  it('never allowlists the removed chat page, whatever the old flag says', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
    process.env.NEXT_PUBLIC_MATRIX_CHAT_ENABLED = 'true';
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const wildcard = rules.find((rule) => rule.userAgent === '*');
    expect(wildcard?.allow).not.toContain('/chat');
  });

  it('disallows private routes on production', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const wildcard = rules.find((rule) => rule.userAgent === '*');
    expect(wildcard?.disallow).toContain('/workspace/');
    expect(wildcard?.disallow).toContain('/admin/');
    expect(wildcard?.disallow).toContain('/api/');
  });

  it('allowlists LLM crawlers for marketing surfaces', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const llm = rules.find((rule) =>
      Array.isArray(rule.userAgent) && rule.userAgent.includes('GPTBot')
    );
    expect(llm).toBeDefined();
    expect(llm?.allow).toContain('/security');
    expect(llm?.allow).toContain('/referrals');
  });

  it('hard-blocks known bad actors on production', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const blocker = rules.find((rule) =>
      Array.isArray(rule.userAgent) && rule.userAgent.includes('Bytespider')
    );
    // Next.js normalizes single-string disallows into arrays in the
    // generated manifest type. Accept either shape.
    const disallow = blocker?.disallow;
    if (Array.isArray(disallow)) {
      expect(disallow).toEqual(['/']);
    } else {
      expect(disallow).toBe('/');
    }
  });

  it('references the sitemap', () => {
    process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
    const r = robots();
    expect(r.sitemap).toEqual(['https://codebase.design/sitemap.xml']);
  });
});
