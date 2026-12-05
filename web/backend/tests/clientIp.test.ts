import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';

// @ts-expect-error — plain JS module
import { clientIp, normalizeIp } from '../lib/clientIp.js';

function upgradeReq(xff: string | undefined, remoteAddress = '127.0.0.1') {
  return {
    headers: xff === undefined ? {} : { 'x-forwarded-for': xff },
    socket: { remoteAddress },
  };
}

describe('clientIp on a raw upgrade request', () => {
  it('uses the hop our proxy wrote, never the caller-typed first entry', () => {
    expect(clientIp(upgradeReq('6.6.6.6, 203.0.113.9'))).toBe('203.0.113.9');
    expect(clientIp(upgradeReq('203.0.113.9'))).toBe('203.0.113.9');
  });

  it('rotating a spoofed prefix does not change the identity', () => {
    const seen = new Set(
      ['1.1.1.1', '2.2.2.2', 'garbage', ''].map((spoof) => clientIp(upgradeReq(`${spoof}, 198.51.100.4`))),
    );
    expect([...seen]).toEqual(['198.51.100.4']);
  });

  it('falls back to the socket peer and normalises IPv4-mapped addresses', () => {
    expect(clientIp(upgradeReq(undefined, '::ffff:192.0.2.7'))).toBe('192.0.2.7');
    expect(clientIp(upgradeReq('not-an-ip', '10.0.0.2'))).toBe('10.0.0.2');
    expect(clientIp({ headers: {}, socket: {} })).toBe('unknown');
  });

  it('normalises brackets, zones and case', () => {
    expect(normalizeIp('[2001:DB8::1]')).toBe('2001:db8::1');
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
    expect(normalizeIp('nope')).toBeNull();
  });
});

describe('clientIp agrees with Express trust proxy 1', () => {
  it('HTTP and the upgrade path derive the same address from the same headers', async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.get('/ip', (req, res) => res.json({ ip: clientIp(req) }));
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const xff = '6.6.6.6, 203.0.113.50';
      const res = await fetch(`http://127.0.0.1:${port}/ip`, { headers: { 'x-forwarded-for': xff } });
      const body = await res.json();
      expect(body.ip).toBe('203.0.113.50');
      expect(clientIp(upgradeReq(xff))).toBe(body.ip);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
