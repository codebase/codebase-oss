import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mocks = vi.hoisted(() => ({ convexMutation: vi.fn() }));

vi.mock('../lib/convexClient.js', () => ({ convexMutation: mocks.convexMutation }));
vi.mock('../middleware/rateLimit.js', () => ({ rateLimit: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../services/mailerService.js', () => ({ sendWaitlistConfirmationOnce: vi.fn() }));
const REFS = { api: { waitlist: {} }, internal: { waitlist: { join: 'internal.waitlist.join' } } };
vi.mock('/convex/_generated/api.js', () => REFS);
vi.mock('../../convex/_generated/api.js', () => REFS);

import router from '../routes/waitlist.js';

function post(body: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const app = express();
    app.use(express.json());
    app.use(router);
    const server = app.listen(0, '127.0.0.1', () => {
      const payload = JSON.stringify(body);
      const r = http.request({
        host: '127.0.0.1', port: (server.address() as any).port, path: '/waitlist', method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      }, (res) => { res.resume(); res.on('end', () => { server.close(); resolve(res.statusCode ?? 0); }); });
      r.on('error', (e) => { server.close(); reject(e); });
      r.end(payload);
    });
  });
}

describe('POST /waitlist', () => {
  it('writes through the internal (admin-key) mutation', async () => {
    mocks.convexMutation.mockResolvedValue({ created: true });
    expect(await post({ email: 'x@example.com' })).toBe(200);
    expect(mocks.convexMutation).toHaveBeenCalledWith('internal.waitlist.join', expect.objectContaining({ email: 'x@example.com' }));
  });
});
