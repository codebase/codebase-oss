import { describe, it, expect, vi } from 'vitest';
import {
  ipIsPrivate, isBlockedCaptureHost, withPreviewPage, MAX_CONCURRENT_CAPTURES, __setPlaywrightLoaderForTests,
} from '../lib/previewCapture.js';

const gotoGate = { release: [] as Array<() => void> };
const fakePlaywright = {
  chromium: {
    launch: async () => ({
      close: async () => {},
      newContext: async () => ({
        route: async () => {},
        newPage: async () => ({
          goto: () => new Promise((resolve) => { gotoGate.release.push(() => resolve(null)); }),
        }),
      }),
    }),
  },
};

// resolver stubs — isBlockedCaptureHost takes an injectable resolve()
const resolveTo = (addrs: string[]) => async () => addrs;
const resolveFails = async () => {
  throw new Error('ENOTFOUND');
};

describe('ipIsPrivate', () => {
  it('flags IPv4 loopback / private / link-local / metadata / CGNAT', () => {
    for (const ip of [
      '0.0.0.0', '127.0.0.1', '10.0.0.1', '172.16.5.5', '172.31.255.255',
      '192.168.1.1', '169.254.169.254', '100.64.0.1',
    ]) expect(ipIsPrivate(ip)).toBe(true);
  });
  it('allows genuinely public IPv4 (incl. just-outside-range)', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.0.1'])
      expect(ipIsPrivate(ip)).toBe(false);
  });
  it('flags IPv6 loopback / ULA / link-local and IPv4-mapped internal', () => {
    for (const ip of ['::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:169.254.169.254', '::ffff:127.0.0.1'])
      expect(ipIsPrivate(ip)).toBe(true);
  });
  it('allows public IPv6 and IPv4-mapped public', () => {
    for (const ip of ['2606:4700:4700::1111', '::ffff:8.8.8.8']) expect(ipIsPrivate(ip)).toBe(false);
  });
});

describe('isBlockedCaptureHost', () => {
  const PORT = 3001;

  it('allows the preview loopback origin on the preview port', async () => {
    expect(await isBlockedCaptureHost('http://127.0.0.1:3001/preview/x/', PORT, resolveFails)).toBe(false);
    expect(await isBlockedCaptureHost('http://localhost:3001/app-api/y', PORT, resolveFails)).toBe(false);
    expect(await isBlockedCaptureHost('http://[::1]:3001/', PORT, resolveFails)).toBe(false);
  });

  it('blocks loopback on any other port', async () => {
    expect(await isBlockedCaptureHost('http://127.0.0.1:9000/', PORT, resolveFails)).toBe(true);
    expect(await isBlockedCaptureHost('http://[::1]:9999/', PORT, resolveFails)).toBe(true);
  });

  it('blocks literal internal IPs without needing DNS', async () => {
    for (const u of [
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.230:3210/',
      'http://10.0.0.5/',
      'http://[fd00::1]/',
    ]) expect(await isBlockedCaptureHost(u, PORT, resolveFails)).toBe(true);
  });

  it('allows literal public IPs', async () => {
    expect(await isBlockedCaptureHost('http://8.8.8.8/', PORT, resolveFails)).toBe(false);
  });

  it('blocks DNS rebinding — a name that resolves to an internal address', async () => {
    expect(await isBlockedCaptureHost('http://metadata.evil.com/', PORT, resolveTo(['169.254.169.254']))).toBe(true);
    // alt-encoded host (resolver normalises 2852039166 -> 169.254.169.254)
    expect(await isBlockedCaptureHost('http://2852039166/', PORT, resolveTo(['169.254.169.254']))).toBe(true);
  });

  it('blocks if ANY resolved address is internal (split-horizon)', async () => {
    expect(await isBlockedCaptureHost('http://mixed.example/', PORT, resolveTo(['93.184.216.34', '10.0.0.1']))).toBe(true);
  });

  it('allows a genuinely public hostname', async () => {
    expect(await isBlockedCaptureHost('https://fonts.gstatic.com/x.woff2', PORT, resolveTo(['142.250.1.1']))).toBe(false);
  });

  it('fails closed when resolution throws', async () => {
    expect(await isBlockedCaptureHost('http://nope.invalid/', PORT, resolveFails)).toBe(true);
  });

  it('ignores non-http(s) schemes (browser-internal)', async () => {
    expect(await isBlockedCaptureHost('data:text/html,hi', PORT, resolveFails)).toBe(false);
    expect(await isBlockedCaptureHost('blob:abc', PORT, resolveFails)).toBe(false);
  });
});

describe('withPreviewPage concurrency', () => {
  it('refuses captures beyond the concurrency cap instead of launching more browsers', async () => {
    __setPlaywrightLoaderForTests(async () => fakePlaywright);
    expect(MAX_CONCURRENT_CAPTURES).toBeGreaterThan(0);
    const running = Array.from({ length: MAX_CONCURRENT_CAPTURES }, () =>
      withPreviewPage({ projectId: 'p' }, async () => 'ok'));
    await vi.waitFor(() => expect(gotoGate.release.length).toBe(MAX_CONCURRENT_CAPTURES));
    await expect(withPreviewPage({ projectId: 'p' }, async () => 'ok')).rejects.toMatchObject({ code: 'CAPTURE_BUSY' });
    for (const release of gotoGate.release.splice(0)) release();
    await expect(Promise.all(running)).resolves.toEqual(Array(MAX_CONCURRENT_CAPTURES).fill('ok'));
    const again = withPreviewPage({ projectId: 'p' }, async () => 'again');
    await vi.waitFor(() => expect(gotoGate.release.length).toBe(1));
    gotoGate.release.splice(0)[0]();
    await expect(again).resolves.toBe('again');
    __setPlaywrightLoaderForTests(null);
  });
});
