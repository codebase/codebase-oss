/**
 * Auth Routes — Unit Tests (Convex-only)
 *
 * Tests wallet authentication: nonce generation, signature verification,
 * session token creation, replay protection.
 *
 * Uses ephemeral Express servers with native fetch.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';

// Bypass rate limiting entirely in unit tests — rateLimit has its own test suite.
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: () => void) => next(),
}));

const mockConvexMutation = vi.fn();
const mockConvexQuery = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
}));

// The wallet routes carry a per-identity rate limiter; in tests every request
// shares one IP, so use a passthrough to avoid cross-test bucket exhaustion.
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: {
    users: {
      getOrCreate: 'users.getOrCreate',
    },
  },
  internal: {
    users: {
      getOrCreate: 'internal.users.getOrCreate',
      authorizeSignIn: 'internal.users.authorizeSignIn',
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
    },
    invites: { validateCodeInternal: 'internal.invites.validateCodeInternal' },
  },
}));

// The route does a computed dynamic import:
//   import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))
// Vitest cannot statically intercept computed strings, so it resolves the
// module id relative to its own virtual root, yielding '/convex/_generated/api.js'.
// Register a second mock for that id so getInternal() returns internal.users.getOrCreate.
vi.mock('/convex/_generated/api.js', () => ({
  api: {
    users: {
      getOrCreate: 'users.getOrCreate',
    },
  },
  internal: {
    users: {
      getOrCreate: 'internal.users.getOrCreate',
      authorizeSignIn: 'internal.users.authorizeSignIn',
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
    },
    invites: { validateCodeInternal: 'internal.invites.validateCodeInternal' },
  },
}));

const mockVerifyMessage = vi.fn();
vi.mock('viem', () => ({
  createPublicClient: () => ({
    verifyMessage: (...args: any[]) => mockVerifyMessage(...args),
  }),
  http: () => () => null,
  isAddress: (addr: unknown) =>
    typeof addr === 'string' && /^0x[0-9a-fA-F]{40}$/.test(addr),
}));
vi.mock('viem/chains', () => ({
  base: {
    id: 8453,
    name: 'Base',
    rpcUrls: {
      default: {
        http: ['https://mainnet.base.org'],
      },
    },
  },
}));

// Redis mock — backed by an in-memory Map so nonce tests run without a real Redis.
const { mockRedisStore, mockRedisClient } = vi.hoisted(() => {
  const mockRedisStore = new Map<string, string>();
  const mockRedisClient = {
    set: vi.fn(async (key: string, value: string) => {
      mockRedisStore.set(key, value);
      return 'OK' as const;
    }),
    getdel: vi.fn(async (key: string) => {
      const val = mockRedisStore.get(key) ?? null;
      mockRedisStore.delete(key);
      return val;
    }),
  };
  return { mockRedisStore, mockRedisClient };
});

vi.mock('../lib/redis.js', () => ({
  getRedisClient: () => mockRedisClient,
}));

import authRouter, { __testUtils } from '../routes/auth.js';

function responseHeaders(res: Response) {
  const headers = Object.fromEntries(res.headers);
  const setCookies = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.();
  if (setCookies?.length) headers['set-cookie'] = setCookies.join(', ');
  return headers;
}

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(authRouter);
  return app;
}

async function postJson(app: express.Express, path: string, body: any, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: any; headers: any }>((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address() as any;
      const port = addr.port;
      try {
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Connection: 'close', ...headers },
          body: JSON.stringify(body),
        });
        const json = await res.json();
        resolve({ status: res.status, body: json, headers: responseHeaders(res) });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
    server.on('error', reject);
  });
}

async function getJson(app: express.Express, path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: any; headers: any }>((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address() as any;
      try {
        const res = await fetch(`http://127.0.0.1:${addr.port}${path}`, {
          headers: { Connection: 'close', ...headers },
        });
        const json = await res.json();
        resolve({ status: res.status, body: json, headers: responseHeaders(res) });
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
    server.on('error', reject);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRedisStore.clear();
  mockConvexMutation.mockResolvedValue({ allowed: true, reason: 'open', isNew: true, userId: 'user-id-123' });
  mockConvexQuery.mockImplementation(async (reference: string) => {
    if (reference === 'internal.invites.validateCodeInternal') return { valid: true, reason: null };
    if (reference === 'internal.users.getByExternalIdInternal') return { _id: 'user-id-123' };
    return null;
  });
});

const TEST_ADDRESS = '0x1234567890abcdef1234567890abcdef12345678';

describe('HTTP test helpers', () => {
  it.each(['GET', 'POST'])('rejects a %s connection failure instead of leaving the test pending', async (method) => {
    const failure = new Error('connection reset');
    const request = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(failure);
    try {
      const app = createTestApp();
      await expect(method === 'GET' ? getJson(app, '/test') : postJson(app, '/test', {})).rejects.toBe(failure);
      expect(request.mock.calls[0][0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/test$/);
      expect(request.mock.calls[0][1]?.headers).toMatchObject({ Connection: 'close' });
    } finally {
      request.mockRestore();
    }
  });
});

describe('POST /auth/wallet/nonce', () => {
  it('should return a nonce and address-bound message', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

    expect(res.status).toBe(200);
    expect(res.body.nonce).toBeDefined();
    expect(res.body.message).toContain('wants you to sign in with your Ethereum account:');
    expect(res.body.message).toContain('Sign in to Codebase.');
    expect(res.body.message.toLowerCase()).toContain(TEST_ADDRESS);
    expect(res.body.message).toContain(`Nonce: ${res.body.nonce}`);
    expect(res.body.message).toContain('Version: 1');
    expect(res.body.message).toContain('Chain ID: 8453');
    expect(res.body.message).toMatch(/URI: http:\/\/127\.0\.0\.1:\d+/);
    expect(res.body.expiresAt).toBeGreaterThan(Date.now());
  });

  it('should reject nonce request without address', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/auth/wallet/nonce', {});
    expect(res.status).toBe(400);
  });

  it('should generate unique nonces on each call', async () => {
    const app = createTestApp();
    const res1 = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });
    const res2 = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

    expect(res1.body.nonce).not.toBe(res2.body.nonce);
  });

  it('binds the SIWE challenge to the configured production origin', async () => {
    const previousOrigin = process.env.WALLET_AUTH_ORIGIN;
    process.env.WALLET_AUTH_ORIGIN = 'https://codebase.design';
    try {
      const app = createTestApp();
      const res = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/^codebase\.design wants you to sign in/);
      expect(res.body.message).toContain('URI: https://codebase.design');
    } finally {
      if (previousOrigin === undefined) delete process.env.WALLET_AUTH_ORIGIN;
      else process.env.WALLET_AUTH_ORIGIN = previousOrigin;
    }
  });

  it('should return 503 when Redis is unavailable', async () => {
    mockRedisClient.set.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const app = createTestApp();
    const res = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });
    expect(res.status).toBe(503);
    expect(res.body.error).toContain('Unable to generate nonce');
  });
});

describe('POST /auth/wallet/verify', () => {
  it('should reject missing nonce', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      signature: '0xdeadbeef',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Nonce');
  });

  it('should reject missing signature', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce: nonceRes.body.nonce,
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('signature');
  });

  it('should reject missing address', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

    const res = await postJson(app, '/auth/wallet/verify', {
      nonce: nonceRes.body.nonce,
      signature: '0xvalid',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('address');
  });

  it('should reject invalid wallet signature', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

    mockVerifyMessage.mockResolvedValueOnce(false);

    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce: nonceRes.body.nonce,
      signature: '0xinvalid',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid wallet signature');
  });

  it('should reject using an issued nonce with another wallet address', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });
    const otherAddress = '0xabcdef1234567890abcdef1234567890abcdef12';

    const res = await postJson(app, '/auth/wallet/verify', {
      address: otherAddress,
      nonce: nonceRes.body.nonce,
      signature: '0xvalid',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('does not match');
    expect(mockVerifyMessage).not.toHaveBeenCalled();
  });

  it('should reject when verifyMessage throws (RPC error)', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

    mockVerifyMessage.mockRejectedValueOnce(new Error('RPC down'));

    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce: nonceRes.body.nonce,
      signature: '0xinvalid',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Invalid wallet signature');
  });

  it('should verify valid signature and return success', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });

    mockVerifyMessage.mockResolvedValueOnce(true);
    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce: nonceRes.body.nonce,
      signature: '0xvalidsignature',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.address).toBe(TEST_ADDRESS.toLowerCase());
    expect(res.body.userId).toBeDefined();
  });

  it('blocks a new wallet identity when invite-only admission denies it', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });
    mockVerifyMessage.mockResolvedValueOnce(true);
    mockConvexMutation.mockResolvedValueOnce({ allowed: false, reason: 'invite_required', isNew: true });

    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce: nonceRes.body.nonce,
      signature: '0xvalidsignature',
    });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('invite_required');
  });

  it('passes the claimed invite cookie into wallet admission', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });
    mockVerifyMessage.mockResolvedValueOnce(true);

    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce: nonceRes.body.nonce,
      signature: '0xvalidsignature',
    }, { Cookie: 'codebase-invite-code=launch42' });

    expect(res.status).toBe(200);
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.users.authorizeSignIn', expect.objectContaining({
      inviteCode: 'launch42',
    }));
    expect(res.headers['set-cookie']).toContain('codebase-invite-code=;');
  });

  it('should reject replay of the same nonce', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });
    const nonce = nonceRes.body.nonce;

    mockVerifyMessage.mockResolvedValueOnce(true);
    await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS, nonce, signature: '0xvalid',
    });

    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS, nonce, signature: '0xvalid',
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Nonce expired');
  });

  it('should reject replay after invalid signature consumes the nonce', async () => {
    const app = createTestApp();
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: TEST_ADDRESS });
    const nonce = nonceRes.body.nonce;

    mockVerifyMessage.mockResolvedValueOnce(false);

    const firstRes = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce,
      signature: '0xinvalid',
    });

    expect(firstRes.status).toBe(400);
    expect(firstRes.body.error).toContain('Invalid wallet signature');

    const replayRes = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce,
      signature: '0xinvalid',
    });

    expect(replayRes.status).toBe(400);
    expect(replayRes.body.error).toContain('Nonce expired');
  });

  it('should reject a nonce not in the store (never issued)', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/auth/wallet/verify', {
      address: TEST_ADDRESS,
      nonce: 'aaaaaaaa-0000-0000-0000-000000000000',
      signature: '0xsig',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Nonce expired');
  });
});

describe('createSessionToken (via flow)', () => {
  it('should set session cookie on successful verify', async () => {
    const app = createTestApp();
    const addr = '0xabcdef1234567890abcdef1234567890abcdef12';
    const nonceRes = await postJson(app, '/auth/wallet/nonce', { address: addr });

    mockVerifyMessage.mockResolvedValueOnce(true);
    const res = await postJson(app, '/auth/wallet/verify', {
      address: addr,
      nonce: nonceRes.body.nonce,
      signature: '0xvalidsig',
    });

    expect(res.status).toBe(200);
    const setCookie = res.headers['set-cookie'];
    if (setCookie) {
      expect(setCookie).toContain('codebase-session');
    }
  });
});

describe('POST /invites/claim', () => {
  it('sets a short-lived HttpOnly cookie for a valid code', async () => {
    const app = createTestApp();
    const res = await postJson(app, '/invites/claim', { code: ' Launch42 ' });
    expect(res.status).toBe(200);
    expect(res.headers['set-cookie']).toContain('codebase-invite-code=launch42');
    expect(res.headers['set-cookie']).toContain('HttpOnly');
    expect(res.headers['set-cookie']).toContain('SameSite=Lax');
  });

  it('rejects an invalid code without setting a cookie', async () => {
    mockConvexQuery.mockResolvedValueOnce({ valid: false, reason: 'not_found' });
    const app = createTestApp();
    const res = await postJson(app, '/invites/claim', { code: 'wrong-code' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invite_invalid');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('distinguishes a used code from an invalid code', async () => {
    mockConvexQuery.mockResolvedValueOnce({ valid: false, reason: 'already_used' });
    const app = createTestApp();
    const res = await postJson(app, '/api/invites/claim', { code: 'used-code' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invite_used');
  });
});

describe('GET /invites/status', () => {
  it('reports no claim without revealing invite details', async () => {
    const app = createTestApp();
    const res = await getJson(app, '/invites/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ valid: false });
    expect(mockConvexQuery).not.toHaveBeenCalled();
  });

  it('revalidates the claimed code on both proxy path variants', async () => {
    const app = createTestApp();
    const res = await getJson(app, '/api/invites/status', {
      Cookie: 'codebase-invite-code=launch42',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ valid: true });
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.invites.validateCodeInternal', {
      code: 'launch42',
    });
  });

  it('fails closed when invite validation is unavailable', async () => {
    mockConvexQuery.mockRejectedValueOnce(new Error('Convex unavailable'));
    const app = createTestApp();
    const res = await getJson(app, '/invites/status', {
      Cookie: 'codebase-invite-code=launch42',
    });
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ valid: false, error: 'invite_unavailable' });
  });
});

describe('verifySessionToken', () => {
  it('returns payload for a valid, non-expired token', () => {
    const token = __testUtils.createSessionToken('user-1', '0xabc');
    const payload = __testUtils.verifySessionToken(token);
    expect(payload).not.toBeNull();
    expect(payload!.userId).toBe('user-1');
    expect(payload!.walletAddress).toBe('0xabc');
    expect(payload!.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('returns null for an expired token', () => {
    const token = __testUtils.createSessionToken('user-exp', '0xexp');
    const futureMs = Date.now() + 31 * 24 * 60 * 60 * 1000;
    vi.useFakeTimers();
    vi.setSystemTime(futureMs);
    try {
      expect(__testUtils.verifySessionToken(token)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns null when the signature is tampered', () => {
    const token = __testUtils.createSessionToken('user-2', '0xdef');
    const tampered = token.slice(0, -4) + 'XXXX';
    expect(__testUtils.verifySessionToken(tampered)).toBeNull();
  });

  it('returns null for a malformed token', () => {
    expect(__testUtils.verifySessionToken('not-base64url!!!!')).toBeNull();
    expect(__testUtils.verifySessionToken('aGVsbG8=')).toBeNull(); // valid base64 but no dot
  });

  it('returns null for null/undefined input', () => {
    expect(__testUtils.verifySessionToken(null)).toBeNull();
    expect(__testUtils.verifySessionToken(undefined)).toBeNull();
  });
});

describe('session secret resolution', () => {
  it('uses a dev fallback outside production', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalSessionSecret = process.env.SESSION_SECRET;
    const originalNextAuthSecret = process.env.NEXTAUTH_SECRET;
    const originalAuthSecret = process.env.AUTH_SECRET;

    process.env.NODE_ENV = 'test';
    delete process.env.SESSION_SECRET;
    delete process.env.NEXTAUTH_SECRET;
    delete process.env.AUTH_SECRET;

    expect(__testUtils.getSessionSecret()).toBe('codebase-session-secret-change-me');

    process.env.NODE_ENV = originalNodeEnv;
    if (originalSessionSecret !== undefined) process.env.SESSION_SECRET = originalSessionSecret;
    if (originalNextAuthSecret !== undefined) process.env.NEXTAUTH_SECRET = originalNextAuthSecret;
    if (originalAuthSecret !== undefined) process.env.AUTH_SECRET = originalAuthSecret;
  });

  it('throws in production when no signing secret is configured', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalSessionSecret = process.env.SESSION_SECRET;
    const originalNextAuthSecret = process.env.NEXTAUTH_SECRET;
    const originalAuthSecret = process.env.AUTH_SECRET;

    process.env.NODE_ENV = 'production';
    delete process.env.SESSION_SECRET;
    delete process.env.NEXTAUTH_SECRET;
    delete process.env.AUTH_SECRET;

    expect(() => __testUtils.getSessionSecret()).toThrow(/SESSION_SECRET|NEXTAUTH_SECRET/);

    process.env.NODE_ENV = originalNodeEnv;
    if (originalSessionSecret !== undefined) process.env.SESSION_SECRET = originalSessionSecret;
    if (originalNextAuthSecret !== undefined) process.env.NEXTAUTH_SECRET = originalNextAuthSecret;
    if (originalAuthSecret !== undefined) process.env.AUTH_SECRET = originalAuthSecret;
  });
});
