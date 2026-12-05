'use client';

import React, { useEffect, useState } from 'react';
import { Alert, Button, Loader, Stack } from '@mantine/core';
import { IconAlertCircle, IconBrandDiscord, IconBrandGoogle, IconBrandGithub, IconBrandWindows } from '@tabler/icons-react';
import { getProviders, signIn } from 'next-auth/react';

type OAuthProviderId = 'google' | 'github' | 'discord' | 'microsoft-entra-id';

type OAuthProviderType = {
  id: OAuthProviderId;
  label: string;
  icon: React.ReactElement;
};

const providers: OAuthProviderType[] = [
  {
    id: 'google',
    label: 'Continue with Google',
    icon: <IconBrandGoogle size={18} />,
  },
  {
    id: 'github',
    label: 'Continue with GitHub',
    icon: <IconBrandGithub size={18} />,
  },
  {
    id: 'microsoft-entra-id',
    label: 'Continue with Microsoft',
    icon: <IconBrandWindows size={18} />,
  },
  {
    id: 'discord',
    label: 'Continue with Discord',
    icon: <IconBrandDiscord size={18} />,
  },
];

interface OAuthButtonsProps {
  mode: 'sign-in' | 'sign-up';
  redirectPath: string;
  onError: (message: string) => void;
}

export function OAuthButtons({
  mode: _mode,
  redirectPath,
  onError,
}: OAuthButtonsProps) {
  const [loadingProvider, setLoadingProvider] = useState<OAuthProviderId | null>(null);
  const [configuredProviders, setConfiguredProviders] = useState<Set<string> | null>(null);
  const [providerError, setProviderError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getProviders()
      .then((available) => {
        if (!cancelled) {
          setConfiguredProviders(new Set(Object.keys(available || {})));
          setProviderError(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setConfiguredProviders(new Set());
          setProviderError(true);
        }
      });
    return () => { cancelled = true; };
  }, []);

  const handleOAuth = async (provider: OAuthProviderType) => {
    setLoadingProvider(provider.id);
    onError('');

    try {
      // NextAuth handles the OAuth dance via /api/auth/signin/<provider> →
      // provider's authorize endpoint → /api/auth/callback/<provider>.
      // callbackUrl is where NextAuth lands after a successful sign-in.
      await signIn(provider.id, {
        callbackUrl: redirectPath || '/workspace',
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'Unable to start the OAuth flow right now.';
      onError(message);
      setLoadingProvider(null);
    }
  };

  if (!configuredProviders) {
    return <Stack align="center" py="sm"><Loader size="sm" /></Stack>;
  }

  const visibleProviders = providers.filter((provider) => configuredProviders.has(provider.id));

  if (providerError || visibleProviders.length === 0) {
    return (
      <Alert color="red" icon={<IconAlertCircle size={16} />}>
        Account sign-in is temporarily unavailable. Please try again shortly.
      </Alert>
    );
  }

  return (
    <Stack gap="xs">
      {visibleProviders.map((provider) => (
        <Button
          key={provider.id}
          variant="outline"
          color="gray"
          leftSection={provider.icon}
          onClick={() => handleOAuth(provider)}
          loading={loadingProvider === provider.id}
        >
          {provider.label}
        </Button>
      ))}
    </Stack>
  );
}
