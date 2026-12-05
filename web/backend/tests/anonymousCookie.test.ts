import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

import {
  ANON_COOKIE_NAME,
  anonBinding,
  createAnonCookieValue,
  ensureAnonCookie,
  readAnonCookie,
  serializeAnonCookie,
  verifyAnonCookieValue,
  // @ts-expect-error — plain JS module
} from '../lib/anonymousCookie.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('signed anonymous cookie', () => {
  it('round-trips a server-minted id', () => {
    const value = createAnonCookieValue('AAAAAAAAAAAAAAAAAAAAAA');
    expect(verifyAnonCookieValue(value)).toBe('AAAAAAAAAAAAAAAAAAAAAA');
    expect(readAnonCookie({ headers: { cookie: `x=1; ${ANON_COOKIE_NAME}=${value}; y=2` } }))
      .toBe('AAAAAAAAAAAAAAAAAAAAAA');
  });

  it('rejects ids the server did not sign', () => {
    const value = createAnonCookieValue('AAAAAAAAAAAAAAAAAAAAAA');
    const [version, , sig] = value.split('.');
    for (const forged of [
      `${version}.BBBBBBBBBBBBBBBBBBBBBB.${sig}`,   // swapped id, old MAC
      `${value.slice(0, -2)}xx`,                    // tampered MAC
      'v1.AAAAAAAAAAAAAAAAAAAAAA',                  // no MAC
      `v2.${value.slice(3)}`,                       // wrong version
      `${value}.extra`,
      'anon_12345678',                              // a browser anon_* id
      '',
      'x'.repeat(500),
    ]) {
      expect(verifyAnonCookieValue(forged), forged).toBeNull();
    }
  });

  it('a different secret invalidates every cookie', () => {
    vi.stubEnv('ANON_COOKIE_SECRET', 'secret-one');
    const value = createAnonCookieValue('AAAAAAAAAAAAAAAAAAAAAA');
    vi.stubEnv('ANON_COOKIE_SECRET', 'secret-two');
    expect(verifyAnonCookieValue(value)).toBeNull();
  });

  it('is HttpOnly, Lax, long-lived, and Secure in production', () => {
    const dev = serializeAnonCookie('v', { secure: false });
    expect(dev).toMatch(/HttpOnly/);
    expect(dev).toMatch(/SameSite=Lax/);
    expect(dev).toMatch(/Path=\//);
    expect(dev).not.toMatch(/Secure/);
    expect(serializeAnonCookie('v', { secure: true })).toMatch(/; Secure$/);
  });

  it('ensureAnonCookie mints only when the request has no valid cookie', () => {
    const fresh: { headers: Record<string, string>; anonCookieId?: string } = { headers: {} };
    const setCookie = ensureAnonCookie(fresh);
    expect(setCookie).toMatch(new RegExp(`^${ANON_COOKIE_NAME}=v1\\.`));
    expect(fresh.anonCookieId).toMatch(/^[A-Za-z0-9_-]{22}$/);

    const cookieValue = setCookie.split(';')[0].split('=')[1];
    const returning: { headers: Record<string, string>; anonCookieId?: string } = {
      headers: { cookie: `${ANON_COOKIE_NAME}=${cookieValue}` },
    };
    expect(ensureAnonCookie(returning)).toBeNull();
    expect(returning.anonCookieId).toBe(fresh.anonCookieId);
  });

  it('binding is a stable hash that never reveals the id', () => {
    const b = anonBinding('AAAAAAAAAAAAAAAAAAAAAA');
    expect(b).toMatch(/^[0-9a-f]{32}$/);
    expect(b).toBe(anonBinding('AAAAAAAAAAAAAAAAAAAAAA'));
    expect(b).not.toBe(anonBinding('BBBBBBBBBBBBBBBBBBBBBB'));
    expect(anonBinding(null)).toBeNull();
  });
});

describe('cookie issuance on the WebSocket upgrade', () => {
  it('the 101 response carries Set-Cookie and a returning browser keeps its id', async () => {
    const server = http.createServer();
    const wss = new WebSocketServer({ noServer: true });
    const seen: string[] = [];
    // Mirrors ws/handler.js attachWsHandler.
    wss.on('headers', (headers, req) => {
      const setCookie = ensureAnonCookie(req);
      if (setCookie) headers.push(`Set-Cookie: ${setCookie}`);
    });
    wss.on('connection', (ws, req) => {
      seen.push((req as unknown as { anonCookieId: string }).anonCookieId);
      ws.close();
    });
    server.on('upgrade', (req, socket, head) => {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const first = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=anon_1`);
      const setCookie = await new Promise<string>((resolve) => {
        first.once('upgrade', (res) => resolve(String(res.headers['set-cookie'] ?? '')));
      });
      await new Promise((resolve) => first.once('close', resolve));
      expect(setCookie).toMatch(/HttpOnly/);
      const cookie = setCookie.split(';')[0];

      const second = new WebSocket(`ws://127.0.0.1:${port}/ws?userId=anon_2`, { headers: { cookie } });
      const secondSetCookie = await new Promise<unknown>((resolve) => {
        second.once('upgrade', (res) => resolve(res.headers['set-cookie']));
      });
      await new Promise((resolve) => second.once('close', resolve));
      expect(secondSetCookie).toBeUndefined();
      // Rotating the query-string anon id did not change the identity.
      expect(seen[1]).toBe(seen[0]);
    } finally {
      wss.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
