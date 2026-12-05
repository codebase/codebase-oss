/**
 * The prompt enhancer is an LLM call the platform pays for. It stays behind
 * sign-in with a strict per-user limit on every plan, and refuses oversized
 * prompts before any provider is called.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const rateLimitOpts = vi.hoisted(() => [] as any[]);
const fetchSpy = vi.hoisted(() => vi.fn());

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: (opts: any) => { rateLimitOpts.push(opts); return (_r: any, _s: any, next: any) => next(); },
}));
vi.mock('../routes/oauth.js', () => ({
  requireAuthOrSession: (req: any, res: any, next: any) => {
    if (!req.headers['x-test-user']) return res.status(401).json({ error: 'missing_auth' });
    req.auth = { sub: req.headers['x-test-user'] };
    return next();
  },
}));
vi.mock('../providers/registry.js', () => ({
  PROVIDERS: { groq: { models: [{ id: 'm' }] } },
  getProviderEndpoint: () => ({ baseUrl: 'http://127.0.0.1:9', apiKey: 'k' }),
}));

// @ts-expect-error — plain JS module
const { default: enhanceRoutes, ENHANCE_PROMPT_MAX_CHARS } = await import('../routes/enhancePrompt.js');

let server: http.Server;
let port: number;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(enhanceRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
  globalThis.fetch = ((...args: any[]) => {
    const url = String(args[0]);
    if (url.includes(`127.0.0.1:${port}`)) return realFetch(...(args as [any, any]));
    fetchSpy(...args);
    return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'x'.repeat(200) } }] }), { status: 200 }));
  }) as typeof fetch;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function post(prompt: string, user: string | null = 'user@example.com') {
  return realFetch(`http://127.0.0.1:${port}/api/enhance-prompt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
    body: JSON.stringify({ prompt }),
  });
}

describe('enhance-prompt limits', () => {
  it('configures a per-user limit through the table the limiter reads, capped on every plan', () => {
    const opts = rateLimitOpts.find((o) => o.family === 'enhance-prompt');
    expect(opts).toBeTruthy();
    expect(opts.max).toBeUndefined();
    for (const tier of ['anon', 'free', 'starter', 'builder', 'pro']) {
      expect(opts.limits[tier].capacity).toBeGreaterThan(0);
      expect(opts.limits[tier].capacity).toBeLessThanOrEqual(10);
    }
  });

  it('requires sign-in', async () => {
    expect((await post('build me a todo app', null)).status).toBe(401);
  });

  it('refuses prompts over the length cap without calling a provider', async () => {
    fetchSpy.mockClear();
    const res = await post('a'.repeat(ENHANCE_PROMPT_MAX_CHARS + 1));
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ENHANCE_PROMPT_MAX_CHARS).toBeLessThanOrEqual(8000);
  });

  it('enhances a normal prompt', async () => {
    fetchSpy.mockClear();
    const res = await post('build me a todo app with dark mode');
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
