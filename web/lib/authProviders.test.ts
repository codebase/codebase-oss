import { describe, expect, it } from 'vitest';
import { buildConfiguredOAuthProviders, getConfiguredOAuthProviderIds } from './authProviders';

describe('auth provider configuration', () => {
  it('only enables OAuth providers with both client id and secret', () => {
    const env = {
      GOOGLE_CLIENT_ID: 'google-id',
      GOOGLE_CLIENT_SECRET: 'google-secret',
      GITHUB_CLIENT_ID: 'github-id',
      GITHUB_CLIENT_SECRET: 'github-secret',
      DISCORD_CLIENT_ID: 'discord-id',
    };

    expect(getConfiguredOAuthProviderIds(env)).toEqual(['google', 'github']);
    expect(buildConfiguredOAuthProviders(env).map((provider) => ('id' in provider ? provider.id : undefined))).toEqual(['google', 'github']);
  });

  it('keeps Discord enabled when its complete credential pair is present', () => {
    const env = {
      DISCORD_CLIENT_ID: 'discord-id',
      DISCORD_CLIENT_SECRET: 'discord-secret',
    };

    expect(getConfiguredOAuthProviderIds(env)).toEqual(['discord']);
    expect(buildConfiguredOAuthProviders(env).map((provider) => ('id' in provider ? provider.id : undefined))).toEqual(['discord']);
  });
});
