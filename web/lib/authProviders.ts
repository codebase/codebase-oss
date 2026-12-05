import Google from 'next-auth/providers/google';
import GitHub from 'next-auth/providers/github';
import Discord from 'next-auth/providers/discord';
import type { Provider } from 'next-auth/providers';

type OAuthProviderId = 'google' | 'github' | 'discord';

type OAuthProviderConfig = {
  id: OAuthProviderId;
  clientIdKey: string;
  clientSecretKey: string;
  create: (credentials: { clientId: string; clientSecret: string }) => Provider;
};

const OAUTH_PROVIDERS: OAuthProviderConfig[] = [
  {
    id: 'google',
    clientIdKey: 'GOOGLE_CLIENT_ID',
    clientSecretKey: 'GOOGLE_CLIENT_SECRET',
    create: (credentials) => Google(credentials),
  },
  {
    id: 'github',
    clientIdKey: 'GITHUB_CLIENT_ID',
    clientSecretKey: 'GITHUB_CLIENT_SECRET',
    create: (credentials) => GitHub(credentials),
  },
  {
    id: 'discord',
    clientIdKey: 'DISCORD_CLIENT_ID',
    clientSecretKey: 'DISCORD_CLIENT_SECRET',
    create: (credentials) => Discord(credentials),
  },
];

function hasValue(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function getConfiguredOAuthProviderIds(env: Record<string, string | undefined> = process.env): OAuthProviderId[] {
  return OAUTH_PROVIDERS
    .filter((provider) => hasValue(env[provider.clientIdKey]) && hasValue(env[provider.clientSecretKey]))
    .map((provider) => provider.id);
}

export function buildConfiguredOAuthProviders(env: Record<string, string | undefined> = process.env) {
  return OAUTH_PROVIDERS.flatMap((provider) => {
    const clientId = env[provider.clientIdKey];
    const clientSecret = env[provider.clientSecretKey];
    if (!hasValue(clientId) || !hasValue(clientSecret)) {
      return [];
    }
    return [provider.create({ clientId, clientSecret })];
  });
}
