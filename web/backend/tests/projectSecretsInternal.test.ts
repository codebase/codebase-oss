import { beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import { _resetMasterKeyCacheForTests, unwrapDek, decryptValue } from '../services/projectSecretsCipher.js';

const { mutation, query, setAdminAuth, warn } = vi.hoisted(() => ({
  mutation: vi.fn(),
  query: vi.fn(),
  setAdminAuth: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('convex/browser', () => ({
  ConvexHttpClient: vi.fn(function (
    this: {
      mutation: typeof mutation;
      query: typeof query;
      setAdminAuth: typeof setAdminAuth;
    },
  ) {
    this.mutation = mutation;
    this.query = query;
    this.setAdminAuth = setAdminAuth;
  }),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ warn }),
}));

vi.mock('../lib/env.js', () => ({
  env: {
    CONVEX_SELF_HOSTED_URL: 'http://127.0.0.1:3232',
    CONVEX_SELF_HOSTED_ADMIN_KEY: 'convex-self-hosted|admin',
    NEXT_PUBLIC_CONVEX_URL: undefined,
    CONVEX_URL: undefined,
  },
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: function requireAuthOrSession(_req: unknown, _res: unknown, next?: () => void) {
    next?.();
  },
  ownsProject: () =>
    function ownsProject(_req: unknown, _res: unknown, next?: () => void) {
      next?.();
    },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () =>
    function rateLimitMiddleware(_req: unknown, _res: unknown, next?: () => void) {
      next?.();
    },
}));

vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  internal: {
    projectSecrets: {
      getProjectKey: 'internal.projectSecrets.getProjectKey',
      ensureProjectKey: 'internal.projectSecrets.ensureProjectKey',
      listForProject: 'internal.projectSecrets.listForProject',
      setSecret: 'internal.projectSecrets.setSecret',
      deleteSecret: 'internal.projectSecrets.deleteSecret',
    },
  },
}));

function getRouteHandler(router: any, method: 'get' | 'post' | 'delete') {
  for (const layer of router.stack) {
    if (!layer.route?.methods?.[method]) continue;
    return layer.route.stack[layer.route.stack.length - 1].handle;
  }
  throw new Error(`Missing ${method.toUpperCase()} handler`);
}

function makeRes() {
  return {
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    statusCode: 200,
    set(key: string, value: string) {
      this.headers[key] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
}

describe('project secrets express route internal refs', () => {
  beforeEach(() => {
    mutation.mockReset();
    query.mockReset();
    setAdminAuth.mockReset();
    warn.mockReset();
    process.env.SECRETS_MASTER_KEK = crypto.randomBytes(32).toString('base64');
    _resetMasterKeyCacheForTests();
  });

  it('queries project secrets through internal refs', async () => {
    const router = (await import('../routes/projectSecrets.js')).default;
    const getHandler = getRouteHandler(router, 'get');
    const res = makeRes();

    query.mockResolvedValueOnce([
      {
        keyName: 'FOO',
        scope: 'both',
        valueFingerprint: '...abc123',
        createdAt: 1,
        updatedAt: 2,
      },
    ]);

    await getHandler({ params: { id: 'proj_123' }, auth: { sub: 'user_123' } }, res);

    expect(setAdminAuth).toHaveBeenCalledWith('convex-self-hosted|admin');
    expect(query).toHaveBeenCalledWith('internal.projectSecrets.listForProject', {
      projectId: 'proj_123',
      callerUserId: 'user_123',
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual({
      secrets: [
        {
          keyName: 'FOO',
          scope: 'both',
          valueFingerprint: '...abc123',
          createdAt: 1,
          updatedAt: 2,
        },
      ],
    });
  });

  it('uses internal refs for create/update and delete writes', async () => {
    const router = (await import('../routes/projectSecrets.js')).default;
    const postHandler = getRouteHandler(router, 'post');
    const deleteHandler = getRouteHandler(router, 'delete');

    query.mockResolvedValueOnce(null);
    mutation.mockImplementation(async (ref, args) => {
      if (ref === 'internal.projectSecrets.ensureProjectKey') query.mockResolvedValue(args);
    });

    const postRes = makeRes();
    await postHandler(
      {
        params: { id: 'proj_123' },
        auth: { sub: 'user_123' },
        body: { keyName: 'FOO', value: 'top-secret', scope: 'preview' },
      },
      postRes,
    );

    expect(query).toHaveBeenNthCalledWith(1, 'internal.projectSecrets.getProjectKey', {
      projectId: 'proj_123',
      callerUserId: 'user_123',
    });
    expect(mutation).toHaveBeenNthCalledWith(
      1,
      'internal.projectSecrets.ensureProjectKey',
      expect.objectContaining({
        projectId: 'proj_123',
        callerUserId: 'user_123',
      }),
    );
    expect(mutation).toHaveBeenNthCalledWith(
      2,
      'internal.projectSecrets.setSecret',
      expect.objectContaining({
        projectId: 'proj_123',
        callerUserId: 'user_123',
        keyName: 'FOO',
        scope: 'preview',
      }),
    );
    expect(postRes.body).toEqual({ ok: true });

    mutation.mockReset();
    const deleteRes = makeRes();
    await deleteHandler(
      {
        params: { id: 'proj_123', name: 'FOO' },
        auth: { sub: 'user_123' },
      },
      deleteRes,
    );
    expect(mutation).toHaveBeenCalledWith('internal.projectSecrets.deleteSecret', {
      projectId: 'proj_123',
      callerUserId: 'user_123',
      keyName: 'FOO',
    });
    expect(deleteRes.body).toEqual({ ok: true });
  });

  it('keeps concurrent first saves decryptable with the single stored key', async () => {
    const router = (await import('../routes/projectSecrets.js')).default;
    const postHandler = getRouteHandler(router, 'post');
    let canonical: any;
    const sealed: any[] = [];
    let initialReads = 0;
    query.mockImplementation(async () => ++initialReads <= 2 ? null : canonical);
    mutation.mockImplementation(async (ref, args) => {
      if (ref === 'internal.projectSecrets.ensureProjectKey') canonical ??= args;
      if (ref === 'internal.projectSecrets.setSecret') sealed.push(args);
    });
    const responses = [makeRes(), makeRes()];
    await Promise.all(['FIRST', 'SECOND'].map((keyName, i) => postHandler({
      params: { id: 'race-project' }, auth: { sub: 'user_123' },
      body: { keyName, value: `dummy-${keyName}`, scope: 'preview' },
    }, responses[i])));

    expect(responses.map((res) => res.body)).toEqual([{ ok: true }, { ok: true }]);
    expect(sealed).toHaveLength(2);
    const dek = unwrapDek({ ciphertext: canonical.wrappedDekCiphertext, iv: canonical.wrappedDekIv, tag: canonical.wrappedDekTag });
    try {
      expect(sealed.map((value) => decryptValue({
        ciphertext: value.valueCiphertext, iv: value.valueIv, tag: value.valueTag,
      }, dek)).sort()).toEqual(['dummy-FIRST', 'dummy-SECOND']);
    } finally { dek.fill(0); }
  });
});
