/**
 * sentry.js — no-op fallback contract tests
 *
 * The Sentry lib must never crash the server when the DSN is missing, when
 * NODE_ENV is not production, or when @sentry/node is uninstalled. Users rely
 * on captureError() being safe to call unconditionally from hot paths
 * (WebSocket message handlers, tool dispatch, build loop).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/logger.js', () => ({
  createLogger: vi.fn(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  })),
}));

describe('backend sentry lib no-op fallback', () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.SENTRY_DSN;
    process.env.NODE_ENV = 'test';
  });

  it('captureError is safe to call before initSentry()', async () => {
    const mod = await import('../lib/sentry.js');
    expect(() => mod.captureError(new Error('boom'), { surface: 'test' })).not.toThrow();
  });

  it('initSentry is a no-op when SENTRY_DSN is missing', async () => {
    const mod = await import('../lib/sentry.js');
    await expect(mod.initSentry()).resolves.toBeUndefined();
  });

  it('initSentry is a no-op when NODE_ENV is not production', async () => {
    process.env.SENTRY_DSN = 'https://dummy@sentry.example/1';
    process.env.NODE_ENV = 'development';
    const mod = await import('../lib/sentry.js');
    await expect(mod.initSentry()).resolves.toBeUndefined();
  });

  it('sentryRequestMiddleware calls next() in no-op mode', async () => {
    const mod = await import('../lib/sentry.js');
    const next = vi.fn();
    mod.sentryRequestMiddleware({ query: {}, body: {} } as any, {} as any, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('sentryErrorHandler returns a pass-through middleware in no-op mode', async () => {
    const mod = await import('../lib/sentry.js');
    const handler = mod.sentryErrorHandler();
    const next = vi.fn();
    const err = new Error('downstream');
    handler(err, {} as any, {} as any, next);
    expect(next).toHaveBeenCalledWith(err);
  });

  it('captureMessage is safe in no-op mode', async () => {
    const mod = await import('../lib/sentry.js');
    expect(() => mod.captureMessage('hello', 'info', { k: 'v' })).not.toThrow();
  });
});
