import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/convexClient.js', () => ({ convexQuery: vi.fn() }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

// @ts-expect-error JS module without types
import { buildHandoff, workspaceUrlFor, sourceUrlFor, callerMayMintPreview } from '../lib/agentHandoff.js';
// @ts-expect-error JS module without types
import { verifyPreviewToken } from '../lib/previewAccess.js';

const ENV_KEYS = ['PREVIEW_DOMAIN', 'NEXT_PUBLIC_APP_URL', 'PUBLIC_APP_URL', 'NEXTAUTH_URL', 'API_BASE_URL', 'PREVIEW_TOKEN_SECRET'];
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.PREVIEW_DOMAIN = 'codebase.tools';
  process.env.NEXT_PUBLIC_APP_URL = 'https://codebase.design/';
  process.env.PREVIEW_TOKEN_SECRET = 'handoff-test-secret';
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const owner = { userId: 'user-1', apiKey: { scopes: ['builds:read'] } };

describe('agent handoff links', () => {
  it('builds the workspace link from the public app URL', () => {
    expect(workspaceUrlFor('abc123')).toBe('https://codebase.design/workspace/abc123');
  });

  it('falls back to codebase.design when no public app URL is configured', () => {
    delete process.env.NEXT_PUBLIC_APP_URL;
    expect(workspaceUrlFor('abc123')).toBe('https://codebase.design/workspace/abc123');
  });

  it('points the source link at the v1 export endpoint on the API base', () => {
    expect(sourceUrlFor('abc123')).toBe('https://codebase.design/api/v1/projects/abc123/export');
    process.env.API_BASE_URL = 'https://api.codebase.design';
    expect(sourceUrlFor('abc123')).toBe('https://api.codebase.design/api/v1/projects/abc123/export');
  });

  it('mints a working preview link on the project origin for the owner', () => {
    const now = Date.UTC(2026, 8, 28, 12);
    const handoff = buildHandoff(owner, { projectId: 'abc123', ownerUserId: 'user-1', now });
    const url = new URL(handoff.previewUrl);
    expect(url.origin).toBe('https://p-abc123.codebase.tools');
    expect(url.pathname).toBe('/preview/abc123/');
    const token = url.searchParams.get('pt');
    expect(verifyPreviewToken('abc123', token, { now })).toBe(true);
    expect(verifyPreviewToken('other-project', token, { now })).toBe(false);
    expect(handoff.previewExpiresAt).toBe(now + 15 * 60 * 1000);
    expect(handoff.workspaceUrl).toBe('https://codebase.design/workspace/abc123');
    expect(handoff.sourceUrl).toBe('https://codebase.design/api/v1/projects/abc123/export');
    expect(handoff.failure).toBeNull();
  });

  it('never mints a preview token for a project the caller does not own', () => {
    const handoff = buildHandoff(
      { userId: 'admin-user', apiKey: { scopes: ['admin:*'] } },
      { projectId: 'abc123', ownerUserId: 'user-1' },
    );
    expect(handoff.previewUrl).toBeNull();
    expect(handoff.previewExpiresAt).toBeNull();
    expect(handoff.workspaceUrl).toBe('https://codebase.design/workspace/abc123');
  });

  it('never mints for an ownerless project', () => {
    expect(callerMayMintPreview({ userId: 'user-1', apiKey: { scopes: ['builds:read'] } }, undefined)).toBe(false);
    expect(callerMayMintPreview({ userId: undefined, apiKey: { scopes: ['builds:read'] } }, undefined)).toBe(false);
  });

  it('requires builds:read to mint', () => {
    expect(callerMayMintPreview({ userId: 'user-1', apiKey: { scopes: ['projects:read'] } }, 'user-1')).toBe(false);
    expect(callerMayMintPreview({ userId: 'user-1', apiKey: { scopes: ['builds:read'] } }, 'user-1')).toBe(true);
    expect(callerMayMintPreview({ userId: 'user-1', apiKey: { scopes: ['admin:*'] } }, 'user-1')).toBe(true);
    const handoff = buildHandoff(
      { userId: 'user-1', apiKey: { scopes: ['projects:read'] } },
      { projectId: 'abc123', ownerUserId: 'user-1' },
    );
    expect(handoff.previewUrl).toBeNull();
  });

  it('uses the same-origin preview path when previews have no own domain', () => {
    delete process.env.PREVIEW_DOMAIN;
    const handoff = buildHandoff(owner, { projectId: 'abc123', ownerUserId: 'user-1' });
    expect(handoff.previewUrl).toBe('https://codebase.design/preview/abc123/');
    expect(handoff.previewExpiresAt).toBeNull();
  });

  it('carries a readable failure for a failed outcome', () => {
    const handoff = buildHandoff(owner, {
      projectId: 'abc123',
      ownerUserId: 'user-1',
      outcome: { status: 'cancelled', reason: 'build-timeout' },
    });
    expect(handoff.failure).toMatchObject({ code: 'build-timeout', retryable: true });
  });

  it('returns only nulls without a project', () => {
    expect(buildHandoff(owner, { projectId: null, ownerUserId: 'user-1' })).toEqual({
      previewUrl: null,
      previewExpiresAt: null,
      workspaceUrl: null,
      sourceUrl: null,
      failure: null,
    });
  });
});
