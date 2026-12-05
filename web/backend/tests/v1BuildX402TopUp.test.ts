/**
 * Belt and braces for the x402 top-up rail: when POST /api/v1/builds itself
 * refuses a wallet account for credits (a project follow-up on its stored
 * model, a payment smaller than the model's minimum, a race), the refusal
 * carries the PAYMENT-REQUIRED offer, so no path leaves a wallet account at
 * a bare 402. Every other account still gets the plain refusal.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { mockCheckBuildAllowed, mockTopUpChallenge } = vi.hoisted(() => ({
  mockCheckBuildAllowed: vi.fn(),
  mockTopUpChallenge: vi.fn(),
}));

vi.mock('../middleware/x402Gate.js', () => ({
  isX402Account: (userId: unknown) => typeof userId === 'string' && userId.startsWith('x402:'),
  x402OrApiKey: () => (req: any, _res: any, next: any) => {
    req.userId = req.headers['x-api-key'] === 'wallet-key' ? 'x402:0xabc' : 'api-user';
    req.apiKey = { scopes: ['builds:read', 'builds:write'] };
    next();
  },
  x402TopUpChallenge: (...args: any[]) => mockTopUpChallenge(...args),
}));
vi.mock('../middleware/apiKeyAuth.js', () => ({ requireApiKey: () => (_req: any, _res: any, next: any) => next() }));
vi.mock('../middleware/rateLimit.js', () => ({
  deriveBuildCreationIdentity: (req: any) => ({ key: `u:${req.userId || 'unknown'}`, tier: 'free' }),
  normalizeRateLimitTier: (tier: string) => tier,
  rateLimit: (opts: any = {}) => Object.assign((_req: any, _res: any, next: any) => next(), { family: opts.family }),
}));
vi.mock('../agent/sessionManager.js', () => ({
  createSession: vi.fn(), getSession: vi.fn(), restoreSession: vi.fn(), switchModel: vi.fn(), sessions: new Map(),
}));
vi.mock('../services/projectService.js', () => ({ projectService: { getProject: vi.fn() } }));
vi.mock('../agent/nativeStreamProcessor.js', () => ({ runBuildTurn: vi.fn(), stopBuild: vi.fn() }));
vi.mock('../lib/logger.js', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));
vi.mock('../lib/convexClient.js', () => ({ convexMutation: vi.fn() }));
vi.mock('../services/creditService.js', () => ({ checkBuildAllowed: (...args: any[]) => mockCheckBuildAllowed(...args) }));
vi.mock('../services/processManager.js', () => ({ ensurePreviewRunning: vi.fn(), stopServer: vi.fn() }));
vi.mock('../providers/registry.js', () => ({ DEFAULT_MODEL: 'gpt-test' }));

import buildsRoutes from '../routes/v1/builds.js';
import { invokeJson } from './helpers/expressHarness.js';

const app = express();
app.use(express.json());
app.use(buildsRoutes);

const post = (key: string) => invokeJson(app, 'POST', '/api/v1/builds', { headers: { 'x-api-key': key }, body: { prompt: 'A counter', model: 'pricey-model' } });
const BELOW_MINIMUM = {
  allowed: false, code: 'insufficient-credits', creditsRemaining: 40,
  reason: 'A build with this model needs about 563 credits and you have 40. Add credits, or pick a cheaper model.',
};

beforeEach(() => {
  mockCheckBuildAllowed.mockReset().mockResolvedValue(BELOW_MINIMUM);
  mockTopUpChallenge.mockReset().mockImplementation(async (_req: any, res: any, extra: any) => {
    res.status(402).set({ 'PAYMENT-REQUIRED': 'offer' }).json({ ...extra, error: 'payment_required', code: 'insufficient-credits', offer: { topUp: true } });
    return true;
  });
});

describe('POST /api/v1/builds credit refusal for a wallet account', () => {
  it('carries the PAYMENT-REQUIRED offer with the route detail', async () => {
    const res = await post('wallet-key');
    expect(res.status).toBe(402);
    expect(res.headers['payment-required']).toBe('offer');
    expect(res.json).toMatchObject({ code: 'insufficient-credits', creditsRemaining: 40, error_description: BELOW_MINIMUM.reason, offer: { topUp: true } });
    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('x402:0xabc', 'pricey-model', expect.anything());
    expect(mockTopUpChallenge).toHaveBeenCalledTimes(1);
  });

  it('falls back to the plain refusal when the offer cannot be built', async () => {
    mockTopUpChallenge.mockResolvedValueOnce(false);
    const res = await post('wallet-key');
    expect(res.status).toBe(402);
    expect(res.headers['payment-required']).toBeUndefined();
    expect(res.json).toMatchObject({ error: 'insufficient-credits', code: 'insufficient-credits', creditsRemaining: 40 });
  });

  it('gives a normal account the plain 402 with no offer', async () => {
    const res = await post('human-key');
    expect(res.status).toBe(402);
    expect(res.headers['payment-required']).toBeUndefined();
    expect(res.json).toMatchObject({ error: 'insufficient-credits', code: 'insufficient-credits', creditsRemaining: 40 });
    expect(mockTopUpChallenge).not.toHaveBeenCalled();
  });

  it('never offers payment for a refusal money cannot fix', async () => {
    mockCheckBuildAllowed.mockResolvedValue({ allowed: false, code: 'concurrent-builds', reason: 'Too many builds' });
    const res = await post('wallet-key');
    expect(res.status).toBe(429);
    expect(mockTopUpChallenge).not.toHaveBeenCalled();
  });
});
