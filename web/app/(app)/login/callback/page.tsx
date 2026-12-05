'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { Box, Stack, Text, Loader } from '@mantine/core';
import { useRouter } from 'next/navigation';
import { getBackendHttpBase } from '@/lib/backend';
import { IconCheck } from '@tabler/icons-react';

export default function LoginCallbackPage() {
  return (
    <Suspense fallback={<Box style={{ minHeight: '100vh', background: '#000' }} />}>
      <LoginCallbackInner />
    </Suspense>
  );
}

function LoginCallbackInner() {
  const { data: session, status } = useSession();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // OAuth params come through the URL (survive the redirect chain)
  const clientId = searchParams?.get('client_id');
  const redirectUri = searchParams?.get('redirect_uri');
  const codeChallenge = searchParams?.get('code_challenge');
  const codeMethod = searchParams?.get('code_challenge_method') || 'S256';
  const scope = searchParams?.get('scope') || 'inference projects credits';
  const state = searchParams?.get('state');

  const isOAuth = clientId && redirectUri && state;

  useEffect(() => {
    if (status === 'loading') return;

    if (status === 'unauthenticated') {
      router.push('/login');
      return;
    }

    if (!isOAuth) {
      // Not a CLI flow — go to workspace
      router.push('/workspace');
      return;
    }

    const userId = session?.user?.id || session?.user?.email;
    if (!userId) {
      setError('Could not determine user identity.');
      return;
    }

    const authorize = async () => {
      try {
        const base = getBackendHttpBase();
        const resp = await fetch(`${base}/oauth/authorize`, { credentials: 'include', 
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: clientId,
            redirect_uri: redirectUri,
            code_challenge: codeChallenge,
            code_challenge_method: codeMethod,
            scope,
            state,
            user_id: userId,
          }),
        });

        if (!resp.ok) {
          const err = await resp.json();
          setError(err.error_description || err.error || 'Authorization failed');
          return;
        }

        const data = await resp.json();

        // Show success briefly, then redirect to CLI localhost
        setDone(true);

        setTimeout(() => {
          const callbackUrl = new URL(redirectUri!);
          callbackUrl.searchParams.set('code', data.code);
          callbackUrl.searchParams.set('state', state!);
          window.location.href = callbackUrl.toString();
        }, 500);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Authorization failed');
      }
    };

    authorize();
  }, [status, session, isOAuth, clientId, redirectUri, codeChallenge, codeMethod, scope, state, router]);

  return (
    <Box
      style={{
        minHeight: '100vh',
        background: '#000',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Stack align="center" gap="md">
        {error ? (
          <>
            <Text size="xl" c="red" fw={600}>Authentication failed</Text>
            <Text size="sm" c="dimmed">{error}</Text>
            <Text size="xs" c="dimmed">Close this tab and try again from the CLI.</Text>
          </>
        ) : done ? (
          <>
            <IconCheck size={48} color="#22c55e" />
            <Text size="lg" c="white" fw={600}>Logged in to Codebase</Text>
            <Text size="sm" c="dimmed">Redirecting to CLI... You can close this tab.</Text>
          </>
        ) : (
          <>
            <Loader size="md" color="blue" />
            <Text size="sm" c="dimmed">Completing authentication...</Text>
          </>
        )}
      </Stack>
    </Box>
  );
}
