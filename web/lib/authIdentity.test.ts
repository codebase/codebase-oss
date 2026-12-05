import { describe, expect, it } from 'vitest';
import { isOAuthEmailVerified, resolveOAuthExternalId } from './authIdentity';

describe('resolveOAuthExternalId', () => {
  it('preserves the established email identity when available', () => {
    expect(resolveOAuthExternalId({
      email: ' user@example.com ',
      provider: 'github',
      providerAccountId: '123',
    })).toBe('user@example.com');
  });

  it('namespaces provider IDs so accounts cannot collide across providers', () => {
    expect(resolveOAuthExternalId({ provider: 'github', providerAccountId: '123' })).toBe('github:123');
    expect(resolveOAuthExternalId({ provider: 'google', providerAccountId: '123' })).toBe('google:123');
  });

  it('falls back to the provider profile subject and rejects missing identities', () => {
    expect(resolveOAuthExternalId({ provider: 'discord', subject: 'abc' })).toBe('discord:abc');
    expect(resolveOAuthExternalId({})).toBeNull();
  });
});

describe('isOAuthEmailVerified', () => {
  const noFetch = (() => { throw new Error('unexpected fetch'); }) as unknown as typeof fetch;

  it('trusts sign-ins that carry no email (identity falls back to provider:id)', async () => {
    expect(await isOAuthEmailVerified({ provider: 'discord', email: null, profile: {}, fetchImpl: noFetch })).toBe(true);
  });

  it('requires Google email_verified', async () => {
    expect(await isOAuthEmailVerified({ provider: 'google', email: 'a@x.com', profile: { email_verified: true }, fetchImpl: noFetch })).toBe(true);
    expect(await isOAuthEmailVerified({ provider: 'google', email: 'a@x.com', profile: { email_verified: false }, fetchImpl: noFetch })).toBe(false);
    expect(await isOAuthEmailVerified({ provider: 'google', email: 'a@x.com', profile: {}, fetchImpl: noFetch })).toBe(false);
  });

  it('requires Discord verified', async () => {
    expect(await isOAuthEmailVerified({ provider: 'discord', email: 'a@x.com', profile: { verified: true }, fetchImpl: noFetch })).toBe(true);
    expect(await isOAuthEmailVerified({ provider: 'discord', email: 'a@x.com', profile: { verified: false }, fetchImpl: noFetch })).toBe(false);
  });

  it('checks the GitHub email list for a verified match', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify([
      { email: 'victim@x.com', verified: false, primary: true },
      { email: 'mine@x.com', verified: true, primary: false },
    ]), { status: 200 })) as unknown as typeof fetch;
    expect(await isOAuthEmailVerified({ provider: 'github', email: 'Mine@x.com', profile: {}, accessToken: 't', fetchImpl })).toBe(true);
    expect(await isOAuthEmailVerified({ provider: 'github', email: 'victim@x.com', profile: {}, accessToken: 't', fetchImpl })).toBe(false);
  });

  it('fails closed when GitHub email lookup fails or no token is present', async () => {
    const failing = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    expect(await isOAuthEmailVerified({ provider: 'github', email: 'a@x.com', profile: {}, accessToken: 't', fetchImpl: failing })).toBe(false);
    expect(await isOAuthEmailVerified({ provider: 'github', email: 'a@x.com', profile: {}, fetchImpl: noFetch })).toBe(false);
  });

  it('rejects emails from providers with no verification signal', async () => {
    expect(await isOAuthEmailVerified({ provider: 'unknown', email: 'a@x.com', profile: { verified: true }, fetchImpl: noFetch })).toBe(false);
  });
});
