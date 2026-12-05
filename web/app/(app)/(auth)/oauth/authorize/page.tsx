'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Alert, Button, Group, List, Loader, Paper, Select, Stack, Text, ThemeIcon,
} from '@mantine/core';
import { IconPlugConnected, IconShieldCheck } from '@tabler/icons-react';
import { getBackendHttpBase } from '@/lib/backend';
import {
  BUDGET_OPTIONS, DEFAULT_BUDGET, budgetCreditsFor, connectUrl, safeRedirect, type ConnectRequest,
} from './consent';

/**
 * /oauth/authorize — consent for MCP connectors (claude.ai, ChatGPT).
 *
 * The connector sends the owner here with an OAuth authorization request.
 * The backend validates it and returns what to show plus a consent token
 * bound to this session; Approve or Deny posts the token back, and the
 * backend answers with the registered redirect to return to. Invalid
 * requests are shown here and never redirected.
 */
export default function AuthorizeConnectorPage() {
  return (
    <Suspense fallback={<Loader size="md" />}>
      <AuthorizeConnector />
    </Suspense>
  );
}

function AuthorizeConnector() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { status } = useSession();
  const [info, setInfo] = useState<ConnectRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [budget, setBudget] = useState<string>(DEFAULT_BUDGET);
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null);

  useEffect(() => {
    if (status === 'unauthenticated') {
      // /login only follows same-site relative paths.
      const here = `${window.location.pathname}${window.location.search}`;
      router.replace(`/login?redirect=${encodeURIComponent(here)}`);
    }
  }, [status, router]);

  useEffect(() => {
    if (status !== 'authenticated' || !searchParams) return;
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(connectUrl(getBackendHttpBase(), new URLSearchParams(searchParams.toString())), {
          credentials: 'include',
        });
        const body = await resp.json().catch(() => ({}));
        if (cancelled) return;
        if (!resp.ok) {
          setError(body.error_description || 'This connection request is not valid.');
          return;
        }
        setInfo(body as ConnectRequest);
      } catch {
        if (!cancelled) setError('Could not load this connection request. Try again.');
      }
    })();
    return () => { cancelled = true; };
  }, [status, searchParams]);

  const decide = async (approve: boolean) => {
    if (!info) return;
    setSubmitting(approve ? 'approve' : 'deny');
    setError(null);
    try {
      const resp = await fetch(`${getBackendHttpBase().replace(/\/+$/, '')}/oauth/connect`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consent_token: info.consent_token,
          approve,
          budget_credits: approve ? budgetCreditsFor(budget) : null,
        }),
      });
      const body = await resp.json().catch(() => ({}));
      const target = resp.ok ? safeRedirect(body.redirect_to, info) : null;
      if (!target) {
        setError(body.error_description || 'Could not record your decision. Start the connection again.');
        setSubmitting(null);
        return;
      }
      window.location.assign(target);
    } catch {
      setError('Could not record your decision. Try again.');
      setSubmitting(null);
    }
  };

  if (status !== 'authenticated' || (!info && !error)) return <Loader size="md" />;

  return (
    <Paper p="xl" radius="md" withBorder style={{ width: '100%', maxWidth: 440 }}>
      <Stack gap="md">
        <Group gap="xs" justify="center">
          <IconPlugConnected size={20} />
          <Text fw={600} size="lg">Connect an app to Codebase</Text>
        </Group>

        {error && <Alert color="red" variant="light">{error}</Alert>}

        {info && (
          <>
            <Text size="sm" ta="center">
              <Text span fw={600}>{info.client_name}</Text> wants to use your Codebase account.
              After you decide you will return to <Text span fw={600}>{info.redirect_host}</Text>.
            </Text>
            <Text size="xs" c="dimmed" ta="center">
              The app chose its own name. Only continue if you started this from {info.redirect_host}.
            </Text>

            <Text size="xs" tt="uppercase" fw={600} c="dimmed">It will be able to</Text>
            <List
              spacing="xs"
              size="sm"
              icon={<ThemeIcon size={18} radius="xl" variant="light"><IconShieldCheck size={12} /></ThemeIcon>}
            >
              {info.permissions.map((line) => <List.Item key={line}>{line}</List.Item>)}
            </List>
            <Text size="xs" c="dimmed">It cannot deploy, publish, change billing or see your chats.</Text>

            <Select
              label="Spending limit for this app"
              description="Builds it starts stop at this limit. Change it or disconnect the app any time in Settings → API keys."
              data={BUDGET_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              value={budget}
              onChange={(value) => setBudget(value || DEFAULT_BUDGET)}
              allowDeselect={false}
            />

            <Group grow mt="xs">
              <Button variant="default" loading={submitting === 'deny'} disabled={!!submitting} onClick={() => decide(false)}>
                Deny
              </Button>
              <Button loading={submitting === 'approve'} disabled={!!submitting} onClick={() => decide(true)}>
                Approve
              </Button>
            </Group>
          </>
        )}
      </Stack>
    </Paper>
  );
}
