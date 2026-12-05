import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { assertPublicHttpUrl, guardedFetch, isPrivateAddress, pinnedRequest } from '../agent/urlGuard.js';

describe('isPrivateAddress', () => {
  it('rejects every range the shell egress guard blocks, plus loopback', () => {
    for (const ip of [
      '169.254.169.254', '169.254.170.2', // cloud metadata
      '172.30.4.20',                       // control-plane RFC1918
      '10.1.2.3', '192.168.1.1', '172.16.0.9',
      '127.0.0.1', '0.0.0.0', '100.64.1.1',
      '::1', 'fd00::1', 'fe80::1', '::ffff:169.254.169.254',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it('rejects IPv4-mapped and embedded-IPv4 spellings in every form', () => {
    for (const ip of [
      '::ffff:7f00:1',          // what new URL() makes of [::ffff:127.0.0.1]
      '::ffff:127.0.0.1',
      '[::ffff:7f00:1]',
      '::ffff:a9fe:a9fe',       // 169.254.169.254
      '::ffff:0a00:0001',       // 10.0.0.1
      '::ffff:6440:0001',       // 100.64.0.1 (CGNAT)
      '::ffff:0:0',
      '::127.0.0.1',            // IPv4-compatible
      '64:ff9b::a9fe:a9fe',     // NAT64 to metadata
      '2002:7f00:1::',          // 6to4 around loopback
      'fe80::1%lo0',
      '255.255.255.255', '224.0.0.1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it('accepts public addresses', () => {
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
});

describe('assertPublicHttpUrl (audit B1)', () => {
  const publicLookup = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);

  it('blocks metadata hostnames and IP literals in private ranges', async () => {
    await expect(assertPublicHttpUrl('http://metadata.google.internal/latest')).rejects.toThrow(/internal hostname/);
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data/')).rejects.toThrow(/private or reserved/);
    await expect(assertPublicHttpUrl('http://172.30.0.5:8080/admin')).rejects.toThrow(/private or reserved/);
    await expect(assertPublicHttpUrl('http://localhost:3001/api')).rejects.toThrow(/internal hostname/);
    await expect(assertPublicHttpUrl('http://[::1]:3001/')).rejects.toThrow(/private or reserved/);
  });

  it('blocks hostnames that resolve into private space', async () => {
    const rebindLookup = vi.fn(async () => [{ address: '10.0.0.7', family: 4 }]);
    await expect(assertPublicHttpUrl('https://evil.example.com/', { lookupFn: rebindLookup }))
      .rejects.toThrow(/resolves into a private/);
  });

  it('allows ordinary public sites', async () => {
    const url = await assertPublicHttpUrl('https://example.com/docs', { lookupFn: publicLookup });
    expect(url.hostname).toBe('example.com');
  });

  it('blocks URL spellings that normalise into private space (audit bypass)', async () => {
    for (const raw of [
      'http://[::ffff:127.0.0.1]:3001/',
      'http://[::ffff:7f00:1]/',
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'http://0x7f.1/',
      'http://2130706433/',
      'http://0177.0.0.1/',
      'http://[64:ff9b::a9fe:a9fe]/',
    ]) {
      await expect(assertPublicHttpUrl(raw), raw).rejects.toThrow(/private or reserved/);
    }
  });

  it('blocks hostnames that resolve to hex-form IPv4-mapped addresses', async () => {
    const mappedLookup = vi.fn(async () => [{ address: '::ffff:7f00:1', family: 6 }]);
    await expect(assertPublicHttpUrl('https://mapped.example.com/', { lookupFn: mappedLookup }))
      .rejects.toThrow(/resolves into a private/);
  });

  it('rejects non-http protocols', async () => {
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toThrow(/unsupported protocol/);
    await expect(assertPublicHttpUrl('gopher://x/')).rejects.toThrow(/unsupported protocol/);
  });
});

describe('guardedFetch redirect discipline (audit B1)', () => {
  it('re-validates every redirect hop — a public site cannot bounce us into metadata', async () => {
    const lookupFn = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
    const fetchFn = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    }));
    await expect(guardedFetch('https://example.com/start', { fetchFn, lookupFn }))
      .rejects.toThrow(/private or reserved/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('caps the body at maxBytes', async () => {
    const lookupFn = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
    const fetchFn = vi.fn(async () => new Response('a'.repeat(10_000), { status: 200 }));
    const { readBody } = await guardedFetch('https://example.com/big', { fetchFn, lookupFn, maxBytes: 1_000 });
    const body = await readBody();
    expect(body.byteLength).toBe(1_000);
  });
});

describe('pinned connection (DNS rebinding)', () => {
  it('connects to the validated address and never re-resolves the hostname', async () => {
    const server = http.createServer((req, res) => {
      res.setHeader('content-type', 'text/plain');
      res.end(`host=${req.headers.host}`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      // rebind.invalid never resolves; reaching the server proves the socket
      // used the pinned answer rather than a second DNS lookup.
      const res = await pinnedRequest(new URL(`http://rebind.invalid:${port}/x`), { address: '127.0.0.1', family: 4 });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(`host=rebind.invalid:${port}`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('hands the validated address to the transport on every hop', async () => {
    const lookupFn = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
    const fetchFn = vi.fn(async () => new Response('ok', { status: 200 }));
    await guardedFetch('https://example.com/', { fetchFn, lookupFn });
    expect(fetchFn).toHaveBeenCalledWith('https://example.com/', expect.objectContaining({ pinnedAddress: '93.184.216.34' }));
  });
});

describe('guardedFetch timeout covers the body read', () => {
  it('aborts a body that trickles past the deadline after fast headers', async () => {
    const intervals: NodeJS.Timeout[] = [];
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('x');
      intervals.push(setInterval(() => res.write('x'), 50));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const lookupFn = vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]);
    // Real transport against the local slow server, carrying guardedFetch's signal.
    const fetchFn = (_url: string, { signal }: any) =>
      pinnedRequest(new URL(`http://slow.invalid:${port}/`), { address: '127.0.0.1', family: 4, signal });
    try {
      const started = Date.now();
      const { readBody } = await guardedFetch('https://example.com/slow', {
        fetchFn, lookupFn, timeoutMs: 400, maxBytes: 10_000_000,
      });
      await expect(readBody()).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      intervals.forEach(clearInterval);
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  }, 10_000);
});
