/**
 * Image attachments reach the vision sidecar only after the message passes
 * the size/type limits and the acceptable-use, anonymous and credit gates,
 * and never more than a few at a time.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

const mocks = vi.hoisted(() => ({
  captionImages: vi.fn(async (images: unknown[]) => images.map(() => 'a picture')),
  createSession: vi.fn(async () => { throw new Error('stop-after-captions'); }),
  checkBuildAllowed: vi.fn(async () => ({ allowed: true, creditsRemaining: 100 })),
}));

vi.mock('../services/imageCaption.js', () => ({ captionImages: mocks.captionImages }));
vi.mock('../services/creditService.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  checkBuildAllowed: mocks.checkBuildAllowed,
  isCreditSystemAvailable: async () => true,
}));
vi.mock('../agent/sessionManager.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSession: () => null,
  restoreSession: async () => null,
  createSession: mocks.createSession,
}));
vi.mock('../routes/oauth.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  verifyJWT: (token: string) => (token === 'signed-in' ? { sub: 'user@example.com', scopes: ['builds:write', 'chat:write'] } : null),
}));
vi.mock('../glue/glueClient.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isGlueAvailable: () => false,
}));

import { attachWsHandler } from '../ws/handler.js';
import { resetBuckets } from '../middleware/rateLimit.js';
import { createAnonCookieValue } from '../lib/anonymousCookie.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
const png = (name = 'a.png') => ({ type: 'image', name, base64: PNG, mimeType: 'image/png' });

let server: http.Server;
let port: number;
let session = 0;

beforeAll(async () => {
  server = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  attachWsHandler(wss);
  server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  resetBuckets();
  mocks.captionImages.mockClear();
  mocks.checkBuildAllowed.mockReset().mockResolvedValue({ allowed: true, creditsRemaining: 100 });
});

/** Send one chat message and collect replies until an error/assistant message. */
async function sendMessage(message: Record<string, unknown>, { token, cookie }: { token?: string; cookie?: string } = {}) {
  session += 1;
  const ws = new WebSocket(
    `ws://127.0.0.1:${port}/ws?session=img-${session}&userId=anon_tester`,
    token ? [`bearer.${token}`] : [],
    cookie ? { headers: { cookie } } : {},
  );
  const replies: any[] = [];
  await new Promise<void>((resolve, reject) => {
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      replies.push(msg);
      if (msg.type === 'ready') ws.send(JSON.stringify({ type: 'message', ...message }));
      if (msg.type === 'error' || msg.type === 'assistant-message') resolve();
    });
  });
  ws.close();
  return replies;
}

describe('image attachment gate', () => {
  it('refuses more than five images without captioning any', async () => {
    const replies = await sendMessage({ message: 'use these', attachments: [1, 2, 3, 4, 5, 6].map((i) => png(`${i}.png`)) });
    expect(replies.find((r) => r.type === 'error')?.data?.message ?? JSON.stringify(replies)).toMatch(/at most 5 images/);
    expect(mocks.captionImages).not.toHaveBeenCalled();
  });

  it('refuses a non-image payload labelled as an image', async () => {
    const fake = { type: 'image', name: 'x.png', base64: Buffer.from('<svg onload=alert(1)>').toString('base64') };
    const replies = await sendMessage({ message: 'look', attachments: [fake] });
    expect(JSON.stringify(replies)).toMatch(/PNG, JPEG, WebP or GIF/);
    expect(mocks.captionImages).not.toHaveBeenCalled();
  });

  it('refuses an oversized image', async () => {
    const huge = { type: 'image', name: 'big.png', base64: PNG + 'A'.repeat(12 * 1024 * 1024) };
    const replies = await sendMessage({ message: 'look', attachments: [huge] });
    expect(JSON.stringify(replies)).toMatch(/larger than/);
    expect(mocks.captionImages).not.toHaveBeenCalled();
  });

  it('does not caption images for a prompt the acceptable-use gate refuses', async () => {
    const replies = await sendMessage({ message: 'build me ransomware', attachments: [png()] });
    expect(replies.some((r) => r.type === 'assistant-message')).toBe(true);
    expect(mocks.captionImages).not.toHaveBeenCalled();
  });

  it('does not caption images for a signed-in caller the credit gate refuses', async () => {
    mocks.checkBuildAllowed.mockResolvedValue({ allowed: false, reason: 'No credits remaining.' });
    const replies = await sendMessage({ message: 'make my site look like this', attachments: [png()] }, { token: 'signed-in' });
    expect(JSON.stringify(replies)).toMatch(/No credits remaining/);
    expect(mocks.captionImages).not.toHaveBeenCalled();
  });

  it('captions valid images for an allowed caller', async () => {
    await sendMessage({ message: 'make my site look like this', attachments: [png(), png('b.png')] }, { token: 'signed-in' });
    expect(mocks.captionImages).toHaveBeenCalledTimes(1);
    expect(mocks.captionImages.mock.calls[0][0]).toHaveLength(2);
  });

  it('caps anonymous captioning per browser', async () => {
    const cookie = `cb_anon=${createAnonCookieValue('CCCCCCCCCCCCCCCCCCCCCC')}`;
    for (let i = 0; i < 2; i += 1) {
      await sendMessage({ message: 'make my site look like this', attachments: [1, 2, 3, 4, 5].map((n) => png(`${n}.png`)) }, { cookie });
    }
    expect(mocks.captionImages).toHaveBeenCalledTimes(2);
    const replies = await sendMessage({ message: 'make my site look like this', attachments: [png()] }, { cookie });
    expect(JSON.stringify(replies)).toMatch(/Sign in/);
    expect(mocks.captionImages).toHaveBeenCalledTimes(2);
  });
});
