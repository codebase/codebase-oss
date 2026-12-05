'use client';

import { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Anchor, Box, Button, Stack, Text, Paper, Group, Divider, Loader } from '@mantine/core';
import { IconTerminal2, IconCheck } from '@tabler/icons-react';
import { getBackendHttpBase } from '@/lib/backend';
import { isDevSettingsBypassEnabled } from '@/lib/devSettingsBypass';
import { Web3WalletLogin } from '@/components/auth/Web3WalletLogin';
import { InviteCodeGate, useIsInviteOnly } from '@/components/auth/InviteCodeGate';
import { OAuthButtons } from '@/components/auth/OAuthButtons';
import { describeAuthFailure } from '@/lib/authErrors';
import { safeReturnPath } from '@/lib/authRedirect';

const CHECKOUT_PLAN_NAMES: Record<string, string> = {
  starter: 'Indie',
  builder: 'Builder',
  pro: 'Pro',
  teams: 'Teams',
};

/**
 * /login — handles both CLI OAuth and normal login.
 *
 * If user is ALREADY logged in + OAuth params present:
 *   → Generate auth code immediately → redirect to CLI localhost
 *   → No need to click Google/GitHub again
 *
 * If user is NOT logged in:
 *   → Show login buttons → after auth, page reloads with session → auto-completes
 */
export default function LoginPage() {
  return (
    <Suspense fallback={<Box style={{ minHeight: '100vh', background: '#000' }} />}>
      <LoginPageInner />
    </Suspense>
  );
}

function LoginPageInner() {
  const searchParams = useSearchParams();
  const { data: session, status } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [processing, setProcessing] = useState(false);

  const requestedRedirect = searchParams?.get('redirect');
  const redirect = requestedRedirect
    ? safeReturnPath(requestedRedirect, typeof window === 'undefined' ? 'http://localhost' : window.location.origin)
    : null;
  const signInFailure = describeAuthFailure(searchParams?.get('error'), searchParams?.get('invite'));
  const clientId = searchParams?.get('client_id');
  const redirectUri = searchParams?.get('redirect_uri');
  const codeChallenge = searchParams?.get('code_challenge');
  const state = searchParams?.get('state');
  const scope = searchParams?.get('scope') || 'inference projects credits';
  // CLI OAuth flow detection: the OAuth 2.0 authorize URL has
  // client_id + redirect_uri + state + code_challenge in the query.
  // The legacy `oauth=true` flag is preserved as an alternative
  // trigger for any inbound link that still uses it.
  const isOAuth = !!(clientId && redirectUri && state && codeChallenge);
  const devBypass = isDevSettingsBypassEnabled();
  const router = useRouter();
  const isInviteOnly = useIsInviteOnly();
  const [inviteVerified, setInviteVerified] = useState(false);

  useEffect(() => {
    if (isInviteOnly !== true) return;
    let cancelled = false;
    fetch('/api/invites/status', { credentials: 'include' })
      .then((response) => response.json())
      .then((body) => { if (!cancelled) setInviteVerified(body.valid === true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isInviteOnly]);

  // If already authenticated with a ?redirect param, go there
  useEffect(() => {
    if (status === 'authenticated' && redirect && !isOAuth) {
      router.replace(redirect);
    }
  }, [status, redirect, isOAuth, router]);

  // If already logged in + OAuth params → generate code and redirect immediately
  useEffect(() => {
    if (status !== 'authenticated' || !isOAuth || processing || done) return;

    const userId = session?.user?.id || session?.user?.email;
    if (!userId) return;

    setProcessing(true);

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
            code_challenge_method: 'S256',
            scope,
            state,
            user_id: userId,
          }),
        });

        if (!resp.ok) {
          const err = await resp.json();
          setError(err.error_description || err.error || 'Authorization failed');
          setProcessing(false);
          return;
        }

        const data = await resp.json();
        setDone(true);

        // Redirect to CLI localhost with auth code
        setTimeout(() => {
          const callbackUrl = new URL(redirectUri!);
          callbackUrl.searchParams.set('code', data.code);
          callbackUrl.searchParams.set('state', state!);
          window.location.href = callbackUrl.toString();
        }, 800);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Authorization failed');
        setProcessing(false);
      }
    };

    authorize();
  }, [status, session, isOAuth, clientId, redirectUri, codeChallenge, scope, state, processing, done]);

  const checkoutPlan = redirect?.startsWith('/checkout?')
    ? new URLSearchParams(redirect.split('?')[1]).get('plan')
    : null;
  const checkoutPlanName = checkoutPlan ? CHECKOUT_PLAN_NAMES[checkoutPlan] ?? null : null;

  // Already logged in + processing OAuth → show spinner/success
  if (isOAuth && status === 'authenticated') {
    return (
      <Box style={{ minHeight: '100vh', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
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
              <Text size="sm" c="dimmed">Authorizing CLI access...</Text>
            </>
          )}
        </Stack>
      </Box>
    );
  }

  // Loading auth state
  if (status === 'loading') {
    return (
      <Box style={{ minHeight: '100vh', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Loader size="md" color="blue" />
      </Box>
    );
  }

  // Not logged in — show login buttons
  return (
    <Box
      style={{
        minHeight: '100vh',
        background: 'radial-gradient(ellipse 80% 60% at 50% -20%, rgba(59, 130, 246, 0.08), transparent 70%), #000',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Stack align="center" gap="xl" style={{ maxWidth: 380, width: '100%', padding: '0 20px' }}>
        <Group gap={0} align="center">
          <svg width="28" height="28" viewBox="7 6 6 7" shapeRendering="crispEdges" style={{ flexShrink: 0, marginRight: -4 }}>
            <rect width="1" height="1" x="9" y="7" fill="#fff" />
            <rect width="1" height="1" x="10" y="7" fill="#fff" />
            <rect width="1" height="1" x="11" y="7" fill="#fff" />
            <rect width="1" height="1" x="8" y="8" fill="#fff" />
            <rect width="1" height="1" x="8" y="9" fill="#fff" />
            <rect width="1" height="1" x="8" y="10" fill="#fff" />
            <rect width="1" height="1" x="9" y="11" fill="#fff" />
            <rect width="1" height="1" x="10" y="11" fill="#fff" />
            <rect width="1" height="1" x="11" y="11" fill="#fff" />
          </svg>
          <span style={{
            fontFamily: 'var(--font-silkscreen), cursive',
            fontSize: 22,
            fontWeight: 400,
            color: '#fff',
            lineHeight: 1,
            letterSpacing: -0.5,
          }}>
            odebase
          </span>
        </Group>

        {isOAuth && (
          <Group gap="xs" style={{ background: 'rgba(59,130,246,0.1)', borderRadius: 8, padding: '8px 16px', border: '1px solid rgba(59,130,246,0.2)' }}>
            <IconTerminal2 size={16} color="#3b82f6" />
            <Text size="sm" c="#3b82f6">Signing in from Codebase CLI</Text>
          </Group>
        )}

        <Paper
          p="xl"
          radius="md"
          style={{
            width: '100%',
            backgroundColor: 'rgba(20, 20, 20, 0.8)',
            border: '1px solid rgba(255,255,255,0.06)',
            backdropFilter: 'blur(20px)',
          }}
        >
          <Stack gap="md">
              <Text size="lg" fw={600} c="white" ta="center">Sign in</Text>

              {signInFailure && !error && (
                <Text role="alert" size="sm" c="red.4" ta="center">{signInFailure}</Text>
              )}

              {isInviteOnly && (
                <Stack gap="sm">
                  {inviteVerified ? (
                    <Group gap="xs" justify="center">
                      <IconCheck size={16} color="#22c55e" />
                      <Text size="sm" c="green">Invite verified for a new account</Text>
                    </Group>
                  ) : (
                    <>
                      <Text size="sm" c="dimmed" ta="center">
                        New to Codebase? Enter your invite before continuing. Existing users can sign in below.
                      </Text>
                      <InviteCodeGate compact onValidated={() => setInviteVerified(true)} />
                    </>
                  )}
                  <Divider label="Sign in or continue" labelPosition="center" color="rgba(255,255,255,0.06)" styles={{ label: { color: '#555' } }} />
                </Stack>
              )}

              {checkoutPlanName && (
                <Text size="sm" c="dimmed" ta="center">
                  Continue to {checkoutPlanName} checkout. Your plan and billing cycle are saved.
                </Text>
              )}

              {error && <Text size="sm" c="red" ta="center">{error}</Text>}

              <OAuthButtons
                mode="sign-in"
                redirectPath={isOAuth ? window.location.href : (redirect || '/workspace')}
                onError={setError}
              />

              <Divider label="or" labelPosition="center" color="rgba(255,255,255,0.06)" styles={{ label: { color: '#555' } }} />

              <Web3WalletLogin
                redirectPath={isOAuth ? window.location.href : (redirect || '/workspace')}
                onError={(msg) => setError(msg)}
              />

              <Text size="xs" c="dimmed" ta="center">
                By signing in, you agree to our{' '}
                <Anchor component={Link} href="/terms" prefetch={false} size="xs" c="dimmed">Terms</Anchor>
                {' '}and{' '}
                <Anchor component={Link} href="/privacy" prefetch={false} size="xs" c="dimmed">Privacy Policy</Anchor>.
              </Text>

              {devBypass && (
                <>
                  <Divider label="dev mode" labelPosition="center" color="rgba(234,179,8,0.2)" styles={{ label: { color: '#ca8a04' } }} />
                  <Button
                    size="md"
                    variant="outline"
                    color="yellow"
                    onClick={() => router.replace(redirect || '/workspace')}
                    styles={{ root: { borderColor: 'rgba(234,179,8,0.3)', color: '#ca8a04' } }}
                  >
                    Continue as Dev User
                  </Button>
                </>
              )}
            </Stack>
        </Paper>

        <Text size="xs" c="dimmed">
          {isOAuth
              ? 'You will be redirected back to the CLI after signing in.'
              : 'No account? One will be created automatically.'}
        </Text>
      </Stack>
    </Box>
  );
}
