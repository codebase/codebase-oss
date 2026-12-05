import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetMyStats = vi.fn();
const mockGenerateCode = vi.fn();
const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../services/referralService.js', () => ({
  getMyStats: (...args: any[]) => mockGetMyStats(...args),
  generateCode: (...args: any[]) => mockGenerateCode(...args),
  getMyEvents: vi.fn(),
  getMyGraph: vi.fn(),
  getMyRewards: vi.fn(),
  trackClick: vi.fn(),
  validateCode: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: {
    users: {
      getByExternalId: 'users.getByExternalId',
    },
    referrals: {
      attributeSignup: 'public.referrals.attributeSignup',
    },
  },
  internal: {
    users: {
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
    },
    referrals: {
      attributeSignup: 'internal.referrals.attributeSignup',
    },
  },
}));

// The route uses a dynamic import with an array-join specifier:
//   import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))
// Vitest's ESM runtime resolves this to an absolute path that differs from
// the relative resolution above. Register the same mock under the absolute
// path that vitest actually resolves at runtime so the handler can find it.
vi.mock('/convex/_generated/api.js', () => ({
  api: {
    users: {
      getByExternalId: 'users.getByExternalId',
    },
    referrals: {
      attributeSignup: 'public.referrals.attributeSignup',
    },
  },
  internal: {
    users: {
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
    },
    referrals: {
      attributeSignup: 'internal.referrals.attributeSignup',
    },
  },
}));

import referralRouter from '../routes/referrals.js';

function getRouteHandler(path: string, method: 'get' | 'post') {
  const layer = (referralRouter as any).stack.find(
    (entry: any) => [entry.route?.path].flat().includes(path) && entry.route.methods?.[method],
  );
  if (!layer) throw new Error(`Route not found: ${method.toUpperCase()} ${path}`);
  // After audit hardening, route stacks are [requireAuthOrSession, …, handler].
  // The actual handler is always the last layer.
  const layers = layer.route.stack;
  return layers[layers.length - 1].handle;
}

// Hit the FIRST handler in the stack — the auth middleware after the
// audit pass. The unauth-rejection tests target this layer directly.
function getAuthGuard(path: string, method: 'get' | 'post') {
  const layer = (referralRouter as any).stack.find(
    (entry: any) => [entry.route?.path].flat().includes(path) && entry.route.methods?.[method],
  );
  if (!layer) throw new Error(`Route not found: ${method.toUpperCase()} ${path}`);
  return layer.route.stack[0].handle;
}

function createRes() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    clearedCookies: [] as Array<{ name: string; options: any }>,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    clearCookie(name: string, options: any) {
      this.clearedCookies.push({ name, options });
      return this;
    },
  };
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetMyStats.mockResolvedValue({
    code: 'alpha',
    clicks: 1,
    signups: 0,
    conversions: 0,
    hostings: 0,
    tier: null,
    nextTier: null,
  });
  mockGenerateCode.mockResolvedValue({ code: 'alpha' });
  mockConvexQuery.mockResolvedValue({ _id: 'users:123' });
  mockConvexMutation.mockImplementation(async (fn) => {
    if (fn !== 'internal.referrals.attributeSignup') {
      throw new Error(`Unexpected function ref: ${String(fn)}`);
    }
    return null;
  });
});

describe('GET /api/referrals/me', () => {
  it('rejects unauthenticated requests even when a userId query param is supplied', async () => {
    const guard = getAuthGuard('/api/referrals/me', 'get');
    const req: any = { query: { userId: 'victim@example.com' }, headers: {} };
    const res = createRes();

    await guard(req, res, () => {});

    expect(res.statusCode).toBe(401);
    expect(mockGetMyStats).not.toHaveBeenCalled();
  });
});

describe('POST /api/referrals/me/code', () => {
  it('rejects unauthenticated code generation even when a userId query param is supplied', async () => {
    const guard = getAuthGuard('/api/referrals/me/code', 'post');
    const req: any = {
      query: { userId: 'victim@example.com' },
      body: { code: 'victim-code' },
      headers: {},
    };
    const res = createRes();

    await guard(req, res, () => {});

    expect(res.statusCode).toBe(401);
    expect(mockGenerateCode).not.toHaveBeenCalled();
  });
});

describe('POST /api/referrals/attribute-signup', () => {
  it('uses the internal Convex attribution mutation after resolving the signed-in external user id', async () => {
    const handler = getRouteHandler('/api/referrals/attribute-signup', 'post');
    // The middleware has already populated req.auth at this layer; simulate it.
    const req: any = {
      auth: { sub: 'member@example.com', scopes: ['*'], client_id: 'session' },
      session: { userId: 'member@example.com' },
      headers: { cookie: 'codebase-ref=launch-partner' },
    };
    const res = createRes();

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ attributed: true });
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.users.getByExternalIdInternal', {
      externalId: 'member@example.com',
    });
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.referrals.attributeSignup', {
      newUserId: 'users:123',
      referralCode: 'launch-partner',
    });
    expect(res.clearedCookies).toEqual([{ name: 'codebase-ref', options: { path: '/' } }]);
  });
});
