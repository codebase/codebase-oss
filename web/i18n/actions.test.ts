import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cookieSet = vi.fn();
const revalidatePath = vi.fn();

vi.mock('next/headers', () => ({
  cookies: async () => ({ set: cookieSet }),
}));

vi.mock('next/cache', () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { setLocaleAction } = await import('./actions');
const { LOCALE_COOKIE } = await import('./config');

describe('setLocaleAction', () => {
  beforeEach(() => {
    cookieSet.mockClear();
    revalidatePath.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('writes the locale cookie with a one-year max-age', async () => {
    await setLocaleAction('de');
    expect(cookieSet).toHaveBeenCalledTimes(1);
    const [name, value, options] = cookieSet.mock.calls[0]!;
    expect(name).toBe(LOCALE_COOKIE);
    expect(value).toBe('de');
    expect(options).toMatchObject({
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60,
    });
  });

  it('marks the cookie secure in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await setLocaleAction('fr');
    expect(cookieSet.mock.calls[0]![2]).toMatchObject({ secure: true });
  });

  it('does not mark the cookie secure outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await setLocaleAction('fr');
    expect(cookieSet.mock.calls[0]![2]).toMatchObject({ secure: false });
  });

  it('revalidates the root layout so the new locale streams in', async () => {
    await setLocaleAction('ja');
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });

  it('rejects unsupported locales without writing a cookie', async () => {
    // @ts-expect-error — exercise the runtime guard with an invalid locale
    await expect(setLocaleAction('xx')).rejects.toThrow(/Unsupported locale/);
    expect(cookieSet).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
