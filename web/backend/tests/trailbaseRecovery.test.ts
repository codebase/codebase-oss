import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redis: {
    get: vi.fn(),
    sadd: vi.fn(),
    set: vi.fn(),
    srem: vi.fn(),
  },
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../lib/redis.js', () => ({
  getRedisClient: () => mocks.redis,
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => mocks.logger,
}));

vi.mock('../lib/env.js', () => ({
  env: {
    NODE_ENV: 'production',
    REDIS_URL: 'redis://unused',
    TRAILBASE_ENV: 'production',
    TRAILBASE_MODE: 'control',
    TRAILBASE_HOST: '10.11.41.35',
    TRAILBASE_CONTROL_PORT: 9000,
    TRAILBASE_CONTROL_BASE_URL: 'http://10.11.41.35:9000',
    TRAILBASE_PUBLIC_BASE_URL: 'https://codebase.design/app-api',
    CONTROL_PLANE_SECRET: 'test-control-secret',
  },
}));

// @ts-expect-error - plain JS module
import { provisionBackend } from '../lib/trailbaseOrchestrator.js';

describe('TrailBase recovery from disposable Redis state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.redis.get.mockResolvedValue(null);
    mocks.redis.sadd.mockResolvedValue(1);
    mocks.redis.set.mockResolvedValue('OK');
  });

  it('recovers an active controller mapping without starting a duplicate', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        instances: 1,
        apps: [{ appId: '48c20d68', port: 9497, uptime: 12_000 }],
      }), { status: 200, headers: { 'content-type': 'application/json' } }))
      .mockResolvedValueOnce(new Response('Ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await provisionBackend('48c20d68');

    expect(result.port).toBe(9497);
    expect(result.url).toBe('http://10.11.41.35:9000/proxy/48c20d68');
    expect(fetchMock.mock.calls[1][0])
      .toBe('http://10.11.41.35:9000/proxy/48c20d68/api/healthcheck');
    expect(mocks.redis.sadd).toHaveBeenCalledWith('cb:trailbase:used_ports', 9497);
    expect(mocks.redis.set).toHaveBeenCalledWith(
      'cb:trailbase:48c20d68',
      expect.any(String),
      'EX',
      86400,
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/start'))).toBe(false);
  });

  it('fails closed when the authoritative controller inventory is unavailable', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(provisionBackend('48c20d68')).rejects.toThrow(
      'TrailBase control inventory unavailable',
    );
    expect(mocks.redis.sadd).not.toHaveBeenCalled();
    expect(mocks.redis.set).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/start'))).toBe(false);
  });
});
