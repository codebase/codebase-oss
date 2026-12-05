import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'crypto';

const authMock = vi.fn();
const ensureOperatorMock = vi.fn(async () => true);

vi.mock('@/lib/auth', () => ({ auth: () => authMock() }));
vi.mock('@/lib/devBypassOperator', () => ({
  ensureDevBypassOperator: () => ensureOperatorMock(),
}));

function decodeClaims(token: string) {
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'));
}

async function get() {
  vi.resetModules();
  const { GET } = await import('./route');
  return GET();
}

describe('convex-token dev bypass', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    authMock.mockReset().mockResolvedValue(null);
    ensureOperatorMock.mockClear();
    // The bypass is dev-only; vitest runs with NODE_ENV=test.
    vi.stubEnv('NODE_ENV', 'development');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    process.env.CONVEX_AUTH_JWT_PRIVATE_KEY = privateKey
      .export({ type: 'pkcs8', format: 'pem' })
      .toString()
      .trim()
      .replace(/\n/g, '\\n');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...saved };
    vi.restoreAllMocks();
  });

  it('stays anonymous with no session and the bypass off', async () => {
    process.env.NEXT_PUBLIC_DEV_SETTINGS_BYPASS = 'false';
    const body = await (await get()).json();

    expect(body).toEqual({ token: null, expiresAt: 0 });
    expect(ensureOperatorMock).not.toHaveBeenCalled();
  });

  it('mints a dev-operator token with no session and the bypass on', async () => {
    process.env.NEXT_PUBLIC_DEV_SETTINGS_BYPASS = 'true';
    const body = await (await get()).json();

    expect(ensureOperatorMock).toHaveBeenCalledOnce();
    expect(decodeClaims(body.token).sub).toBe('dev-bypass');
  });

  it('prefers the real session over the bypass identity', async () => {
    process.env.NEXT_PUBLIC_DEV_SETTINGS_BYPASS = 'true';
    authMock.mockResolvedValue({ user: { id: 'real@example.com' } });
    const body = await (await get()).json();

    expect(ensureOperatorMock).not.toHaveBeenCalled();
    expect(decodeClaims(body.token).sub).toBe('real@example.com');
  });
});
