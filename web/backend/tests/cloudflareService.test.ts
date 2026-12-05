import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dnsMock = vi.hoisted(() => ({
  resolveCname: vi.fn(),
  resolve4: vi.fn(),
  resolve6: vi.fn(),
}));

vi.mock('node:dns/promises', () => dnsMock);

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

async function loadService() {
  vi.resetModules();
  return import('../services/cloudflareService.js');
}

describe('cloudflareService TLS automation contract', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    dnsMock.resolveCname.mockReset();
    dnsMock.resolve4.mockReset();
    dnsMock.resolve6.mockReset();
  });

  afterEach(() => {
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.CLOUDFLARE_ZONE_ID;
    delete process.env.CDN_ORIGIN_A_RECORDS;
  });

  it('documents first-party and custom-domain TLS automation modes', async () => {
    const { TLS_AUTOMATION_CONTRACT } = await loadService();

    expect(TLS_AUTOMATION_CONTRACT.firstParty).toEqual({
      routing: 'proxied-cname',
      tls: 'cloudflare-universal-ssl',
      minTlsVersion: '1.2',
      automation: 'createSubdomainRecord',
    });
    expect(TLS_AUTOMATION_CONTRACT.customDomains).toEqual({
      routing: 'cloudflare-for-saas-custom-hostname',
      tls: 'ssl-for-saas-dv',
      minTlsVersion: '1.2',
      ownershipCheck: 'cname-or-a-record-verification',
      automation: 'addCustomHostname',
    });
  });

  it('requires Cloudflare token and zone before enabling automation', async () => {
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.CLOUDFLARE_ZONE_ID;
    let service = await loadService();
    expect(service.isCloudflareConfigured()).toBe(false);

    process.env.CLOUDFLARE_API_TOKEN = 'cf-token';
    process.env.CLOUDFLARE_ZONE_ID = 'zone-1';
    service = await loadService();
    expect(service.isCloudflareConfigured()).toBe(true);
  });

  it('verifies a custom domain by matching the expected CNAME target', async () => {
    dnsMock.resolveCname.mockResolvedValueOnce(['sites.codebase.guru']);
    const { verifyDomainTarget } = await loadService();

    await expect(verifyDomainTarget('www.example.com', 'sites.codebase.guru')).resolves.toEqual({
      verified: true,
      actual: 'sites.codebase.guru',
      method: 'cname',
    });
    expect(dnsMock.resolve4).not.toHaveBeenCalled();
  });

  it('falls back to configured A records for apex custom domains', async () => {
    process.env.CDN_ORIGIN_A_RECORDS = '203.0.113.10, 2001:db8::10';
    dnsMock.resolveCname.mockRejectedValueOnce(Object.assign(new Error('no cname'), { code: 'ENODATA' }));
    dnsMock.resolve4.mockResolvedValueOnce(['203.0.113.10']);
    dnsMock.resolve6.mockResolvedValueOnce([]);
    const { verifyDomainTarget } = await loadService();

    await expect(verifyDomainTarget('example.com', 'sites.codebase.guru')).resolves.toEqual({
      verified: true,
      method: 'address',
      actual: '203.0.113.10',
      actualAddresses: ['203.0.113.10'],
      expectedAddresses: ['203.0.113.10', '2001:db8::10'],
      error: undefined,
    });
  });
});

describe('createSubdomainRecord never takes over an existing record', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token';
    process.env.CLOUDFLARE_ZONE_ID = 'zone-1';
    process.env.CDN_ORIGIN_HOST = 'origin.example.net';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.CLOUDFLARE_ZONE_ID;
    delete process.env.CDN_ORIGIN_HOST;
  });

  const reply = (result: unknown) => ({ json: async () => ({ success: true, result }) });

  it('refuses with a typed taken error instead of patching a record it did not create', async () => {
    fetchMock.mockResolvedValueOnce(reply([{ id: 'rec-other', content: 'elsewhere.example.com', proxied: false }]));
    const { createSubdomainRecord, DnsRecordTakenError } = await loadService();

    const attempt = createSubdomainRecord('demo');
    await expect(attempt).rejects.toBeInstanceOf(DnsRecordTakenError);
    await expect(attempt).rejects.toMatchObject({ code: 'DNS_RECORD_TAKEN' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });

  it('looks up every record type for the name, not only CNAMEs', async () => {
    fetchMock.mockResolvedValueOnce(reply([{ id: 'rec-a', type: 'A', content: '203.0.113.9' }]));
    const { createSubdomainRecord } = await loadService();

    await expect(createSubdomainRecord('demo')).rejects.toMatchObject({ code: 'DNS_RECORD_TAKEN' });
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('type=CNAME');
  });

  it('creates the record when the name is free', async () => {
    fetchMock
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply({ id: 'rec-new' }));
    const { createSubdomainRecord } = await loadService();

    await expect(createSubdomainRecord('demo')).resolves.toEqual({ id: 'rec-new', hostname: 'demo.codebase.guru' });
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST' });
  });
});
