/**
 * Server-side reads for the /proof page: the newest recorded probe run and
 * the live x402 offer. Both degrade to null so the page always renders.
 */

export interface ProbeRun {
  probe: string;
  passed: number;
  total: number;
  durationMs?: number;
  notes?: string;
}

export interface ProofRun {
  releaseSha: string;
  releaseName: string;
  recordedAt: number;
  ok: boolean;
  runs: ProbeRun[];
}

export interface LiveOffer {
  price: string;
  network: string;
  credits: number;
}

const DEFAULT_BACKEND = 'http://127.0.0.1:3001';
const TIMEOUT_MS = 1500;
export const OFFER_MEMO_MS = 5 * 60 * 1000;

/** Same precedence as the other server-side proxies to the Express backend. */
export function backendBase(env: Record<string, string | undefined> = process.env): string {
  const raw = env.BACKEND_HTTP_BASE
    || env.NEXT_PUBLIC_API_BASE_URL
    || env.NEXT_PUBLIC_BACKEND_HTTP_BASE
    || env.NEXT_PUBLIC_BACKEND_URL
    || DEFAULT_BACKEND;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_BACKEND;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return DEFAULT_BACKEND;
  }
}

type Fetch = typeof fetch;

function isRun(value: unknown): value is ProofRun {
  if (!value || typeof value !== 'object') return false;
  const run = value as Record<string, unknown>;
  return typeof run.releaseSha === 'string'
    && typeof run.releaseName === 'string'
    && typeof run.recordedAt === 'number'
    && typeof run.ok === 'boolean'
    && Array.isArray(run.runs)
    && run.runs.every((r) => r && typeof r === 'object'
      && typeof (r as ProbeRun).probe === 'string'
      && Number.isFinite((r as ProbeRun).passed)
      && Number.isFinite((r as ProbeRun).total));
}

/** The newest run, or null when none is recorded or the backend is unreachable. */
export async function fetchLatestProofRun(fetchImpl: Fetch = fetch, base = backendBase()): Promise<ProofRun | null> {
  try {
    const res = await fetchImpl(`${base}/api/v1/proof/latest`, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status !== 200) return null;
    const body: unknown = await res.json();
    return isRun(body) ? body : null;
  } catch {
    return null;
  }
}

let offerMemo: { value: LiveOffer | null; expiresAt: number } = { value: null, expiresAt: 0 };

/**
 * The offer a keyless build request gets today, read from the backend's own
 * 402 so the page never quotes a stale price. One request per server every
 * five minutes; null when x402 is off or the backend is unreachable.
 */
export async function fetchLiveOffer(fetchImpl: Fetch = fetch, base = backendBase(), now = Date.now): Promise<LiveOffer | null> {
  if (offerMemo.expiresAt > now()) return offerMemo.value;
  let value: LiveOffer | null = null;
  try {
    const res = await fetchImpl(`${base}/api/v1/builds`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ prompt: 'proof page: read the current offer' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 402) {
      const body = (await res.json()) as { offer?: Partial<LiveOffer> };
      const offer = body?.offer;
      if (offer && typeof offer.price === 'string' && typeof offer.network === 'string' && Number.isInteger(offer.credits)) {
        value = { price: offer.price, network: offer.network, credits: offer.credits as number };
      }
    }
  } catch {
    value = null;
  }
  offerMemo = { value, expiresAt: now() + (value ? OFFER_MEMO_MS : 0) };
  return value;
}

export function resetOfferMemo(): void {
  offerMemo = { value: null, expiresAt: 0 };
}
