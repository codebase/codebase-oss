/**
 * Idempotency-Key middleware: a retried build request must return the
 * original response instead of starting (and charging for) a second build.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import { createFakeRedis } from './helpers/fakeRedis.js';

const mocks = vi.hoisted(() => ({ redis: null as any, logs: [] as unknown[][] }));

vi.mock('../lib/redis.js', () => ({ getRedisClient: () => mocks.redis }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => {
    const record = (...args: unknown[]) => { mocks.logs.push(args); };
    return { info: record, warn: record, error: record, debug: record };
  },
}));

import {
  IDEMPOTENCY_KEY_MAX_LENGTH,
  IDEMPOTENCY_TTL_SECONDS,
  idempotency,
  // @ts-expect-error JS module without types
} from '../lib/idempotency.js';
import { invokeJson } from './helpers/expressHarness.js';

let handler: ReturnType<typeof vi.fn>;

function buildApp({ owner = (req: any) => req.headers['x-user'] || null } = {}) {
  const app = express();
  app.use(express.json());
  app.post('/things', idempotency({ owner, pendingTtlSeconds: 60 }), (req, res) => handler(req, res));
  app.post('/other', idempotency({ owner, pendingTtlSeconds: 60 }), (req, res) => handler(req, res));
  return app;
}

let app: express.Express;
let counter = 0;

beforeEach(() => {
  mocks.redis = createFakeRedis();
  mocks.logs = [];
  counter = 0;
  handler = vi.fn((req: any, res: any) => {
    counter += 1;
    res.status(202).json({ id: `build-${counter}`, prompt: req.body?.prompt });
  });
  app = buildApp();
});

const post = (body: unknown, key?: string, user = 'u1', path = '/things') => invokeJson(app, 'POST', path, {
  headers: { 'x-user': user, ...(key !== undefined ? { 'idempotency-key': key } : {}) },
  body,
});

describe('idempotency middleware', () => {
  it('passes through when no key is sent', async () => {
    await post({ prompt: 'a' });
    await post({ prompt: 'a' });
    expect(handler).toHaveBeenCalledTimes(2);
    expect(mocks.redis.values.size).toBe(0);
  });

  it('replays the original status and body for the same user and key', async () => {
    const first = await post({ prompt: 'a' }, 'key-1');
    const second = await post({ prompt: 'a' }, 'key-1');

    expect(handler).toHaveBeenCalledTimes(1);
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.json).toEqual(first.json);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();
  });

  it('treats key order in the body as the same request', async () => {
    await post({ prompt: 'a', model: 'm' }, 'key-1');
    const again = await post({ model: 'm', prompt: 'a' }, 'key-1');
    expect(handler).toHaveBeenCalledTimes(1);
    expect(again.status).toBe(202);
  });

  it('rejects the same key with a different body with 409', async () => {
    await post({ prompt: 'a' }, 'key-1');
    const res = await post({ prompt: 'b' }, 'key-1');

    expect(handler).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(409);
    expect(res.json).toMatchObject({ error: 'idempotency_key_reused' });
  });

  it('rejects the same key on a different endpoint with 409', async () => {
    await post({ prompt: 'a' }, 'key-1');
    const res = await post({ prompt: 'a' }, 'key-1', 'u1', '/other');
    expect(res.status).toBe(409);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('scopes keys per user', async () => {
    const a = await post({ prompt: 'a' }, 'key-1', 'u1');
    const b = await post({ prompt: 'a' }, 'key-1', 'u2');

    expect(handler).toHaveBeenCalledTimes(2);
    expect((a.json as any).id).not.toBe((b.json as any).id);
  });

  it('lets only one of two concurrent duplicates run', async () => {
    let finish!: () => void;
    handler = vi.fn((req: any, res: any) => new Promise<void>((resolve) => {
      finish = () => { res.status(202).json({ id: 'only' }); resolve(); };
    }));

    const first = post({ prompt: 'a' }, 'key-1');
    await new Promise((r) => setTimeout(r, 5));
    const second = await post({ prompt: 'a' }, 'key-1');

    expect(second.status).toBe(409);
    expect(second.json).toMatchObject({ error: 'idempotency_request_in_progress' });
    expect(second.headers['retry-after']).toBeDefined();
    finish();
    expect((await first).status).toBe(202);
    expect(handler).toHaveBeenCalledTimes(1);

    const third = await post({ prompt: 'a' }, 'key-1');
    expect(third.json).toEqual({ id: 'only' });
  });

  it('releases the key when the request fails so it can be retried', async () => {
    handler = vi.fn((_req: any, res: any) => { res.status(503).json({ error: 'billing_unavailable' }); });
    const failed = await post({ prompt: 'a' }, 'key-1');
    expect(failed.status).toBe(503);

    handler = vi.fn((_req: any, res: any) => { res.status(202).json({ id: 'second-try' }); });
    const retried = await post({ prompt: 'a' }, 'key-1');
    expect(retried.status).toBe(202);
    expect(retried.json).toEqual({ id: 'second-try' });
  });

  it('keeps completed results for 24 hours', async () => {
    await post({ prompt: 'a' }, 'key-1');
    const [ttl] = [...mocks.redis.ttls.values()];
    expect(IDEMPOTENCY_TTL_SECONDS).toBe(24 * 60 * 60);
    expect(ttl).toBeGreaterThan(IDEMPOTENCY_TTL_SECONDS - 5);
    expect(ttl).toBeLessThanOrEqual(IDEMPOTENCY_TTL_SECONDS);
  });

  it('rejects over-long and non-printable keys with 400', async () => {
    const long = await post({ prompt: 'a' }, 'k'.repeat(IDEMPOTENCY_KEY_MAX_LENGTH + 1));
    const spaced = await post({ prompt: 'a' }, 'has space');
    const empty = await post({ prompt: 'a' }, '');

    for (const res of [long, spaced, empty]) {
      expect(res.status).toBe(400);
      expect(res.json).toMatchObject({ error: 'invalid_idempotency_key' });
    }
    expect(handler).not.toHaveBeenCalled();
    const ok = await post({ prompt: 'a' }, 'k'.repeat(IDEMPOTENCY_KEY_MAX_LENGTH));
    expect(ok.status).toBe(202);
  });

  it('never stores or logs the raw key', async () => {
    mocks.redis.set = vi.fn(async () => { throw new Error('redis down'); });
    await post({ prompt: 'a' }, 'secret-key-value');
    expect(JSON.stringify(mocks.logs)).not.toContain('secret-key-value');

    mocks.redis = createFakeRedis();
    await post({ prompt: 'a' }, 'secret-key-value');
    const stored = [...mocks.redis.values.entries()].flat().join('\n');
    expect(stored).not.toContain('secret-key-value');
  });

  it('fails closed with 503 when the store is unavailable', async () => {
    mocks.redis.set = vi.fn(async () => { throw new Error('redis down'); });
    const res = await post({ prompt: 'a' }, 'key-1');

    expect(res.status).toBe(503);
    expect(res.json).toMatchObject({ error: 'idempotency_unavailable' });
    expect(handler).not.toHaveBeenCalled();
  });

  it('ignores the credential field when fingerprinting the body', async () => {
    await post({ prompt: 'a', apiKey: 'one' }, 'key-1');
    const res = await post({ prompt: 'a', apiKey: 'two' }, 'key-1');
    expect(res.status).toBe(202);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
