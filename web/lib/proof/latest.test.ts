import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OFFER_MEMO_MS, backendBase, fetchLatestProofRun, fetchLiveOffer, resetOfferMemo } from './latest';

const RUN = {
  releaseSha: 'bbaf510c',
  releaseName: 'engine32',
  recordedAt: 1_762_300_000_000,
  ok: true,
  runs: [{ probe: 'agent-journey-smoke', passed: 22, total: 22 }],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
// A vi.fn standing in for global fetch; the production signature is wider than the tests need.
const fake = (impl: () => Promise<Response>) => vi.fn(impl) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

describe('backendBase', () => {
  it('follows the same env precedence as the other server-side proxies', () => {
    expect(backendBase({})).toBe('http://127.0.0.1:3001');
    expect(backendBase({ BACKEND_HTTP_BASE: 'https://api.internal/' })).toBe('https://api.internal');
    expect(backendBase({ NEXT_PUBLIC_BACKEND_URL: 'https://codebase.design' })).toBe('https://codebase.design');
    expect(backendBase({ BACKEND_HTTP_BASE: 'ftp://nope' })).toBe('http://127.0.0.1:3001');
    expect(backendBase({ BACKEND_HTTP_BASE: 'not a url' })).toBe('http://127.0.0.1:3001');
  });
});

describe('fetchLatestProofRun', () => {
  it('reads the backend without caching and returns the run', async () => {
    const fetchImpl = fake(async () => json(RUN));
    expect(await fetchLatestProofRun(fetchImpl, 'http://backend')).toEqual(RUN);
    expect(fetchImpl).toHaveBeenCalledWith('http://backend/api/v1/proof/latest', expect.objectContaining({ cache: 'no-store' }));
  });

  it('is null when nothing is recorded, the shape is wrong, or the backend is down', async () => {
    expect(await fetchLatestProofRun(fake(async () => json({ error: 'No proof run recorded yet' }, 404)), 'http://b')).toBeNull();
    expect(await fetchLatestProofRun(fake(async () => json({ releaseSha: 1 })), 'http://b')).toBeNull();
    expect(await fetchLatestProofRun(fake(async () => { throw new Error('ECONNREFUSED'); }), 'http://b')).toBeNull();
    expect(await fetchLatestProofRun(fake(async () => new Response('<html>', { status: 200 })), 'http://b')).toBeNull();
  });
});

describe('fetchLiveOffer', () => {
  beforeEach(() => resetOfferMemo());

  it('quotes the price and credits from a keyless 402, and remembers it for five minutes', async () => {
    const offer = { price: '$1.00', network: 'eip155:8453', credits: 200, apiKeyIssued: true, docs: 'https://codebase.design/agents' };
    const fetchImpl = fake(async () => json({ error: 'payment_required', offer }, 402));
    let clock = 1_000;
    const now = () => clock;
    expect(await fetchLiveOffer(fetchImpl, 'http://b', now)).toEqual({ price: '$1.00', network: 'eip155:8453', credits: 200 });
    expect(fetchImpl).toHaveBeenCalledWith('http://b/api/v1/builds', expect.objectContaining({ method: 'POST', cache: 'no-store' }));
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.stringify(init.headers)).not.toMatch(/api-key|authorization/i);

    await fetchLiveOffer(fetchImpl, 'http://b', now);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    clock += OFFER_MEMO_MS + 1;
    await fetchLiveOffer(fetchImpl, 'http://b', now);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('is null, and not remembered, when x402 is off or the backend is unreachable', async () => {
    const keyRequired = fake(async () => json({ error: 'API key required. Pass X-API-Key header.' }, 401));
    expect(await fetchLiveOffer(keyRequired, 'http://b')).toBeNull();
    expect(await fetchLiveOffer(keyRequired, 'http://b')).toBeNull();
    expect(keyRequired).toHaveBeenCalledTimes(2);
    expect(await fetchLiveOffer(fake(async () => { throw new Error('timeout'); }), 'http://b')).toBeNull();
    expect(await fetchLiveOffer(fake(async () => json({ offer: { price: 1 } }, 402)), 'http://b')).toBeNull();
  });
});
