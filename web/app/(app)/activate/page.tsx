'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Box, Button, Stack, Text, Paper, Group, Loader, TextInput, List, ThemeIcon,
} from '@mantine/core';
import { IconTerminal2, IconCheck, IconX, IconShieldCheck } from '@tabler/icons-react';
import { getBackendHttpBase } from '@/lib/backend';

/**
 * /activate — device authorization approval page (RFC 8628).
 *
 * An agent CLI (Claude Code / OpenCode / Codex) prints a user_code and
 * sends the user here. After signing in, the user confirms the code and
 * approves; the CLI — which is polling /oauth/token — then receives its
 * tokens. The device_code secret never touches the browser; approval is
 * bound to the user's verified session server-side.
 */
export default function ActivatePage() {
  return (
    <Suspense fallback={<Box style={{ minHeight: '100vh', background: '#000' }} />}>
      <ActivatePageInner />
    </Suspense>
  );
}

type DeviceInfo = {
  user_code: string;
  client_name: string;
  scopes: string[];
  status: 'pending' | 'approved' | 'denied';
  expired: boolean;
};

function ActivatePageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { status } = useSession();

  const [code, setCode] = useState(searchParams?.get('user_code') || '');
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState<'approved' | 'denied' | null>(null);

  // Unauthenticated users get bounced to /login and returned here with the
  // code preserved, so they land back on the consent screen after sign-in.
  useEffect(() => {
    if (status === 'unauthenticated') {
      // /login only follows same-origin paths, so hand it path + query.
      const here = typeof window !== 'undefined'
        ? `${window.location.pathname}${window.location.search}`
        : '/activate';
      router.replace(`/login?redirect=${encodeURIComponent(here)}`);
    }
  }, [status, router]);

  // Only the most recent lookup may update the screen; an older answer that
  // lands late must not replace the code the user is now looking at.
  const lookupSeqRef = useRef(0);
  const prefilledLookupDoneRef = useRef(false);

  const lookup = useCallback(async (userCode: string) => {
    const seq = ++lookupSeqRef.current;
    const isCurrent = () => seq === lookupSeqRef.current;
    setError(null);
    setLoading(true);
    try {
      const base = getBackendHttpBase();
      const resp = await fetch(`${base}/oauth/device?user_code=${encodeURIComponent(userCode)}`, {
        credentials: 'include',
      });
      if (!isCurrent()) return;
      if (resp.status === 404) {
        setError('That code was not found. Check it and try again.');
        setInfo(null);
        return;
      }
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}));
        if (!isCurrent()) return;
        setError(e.error_description || e.error || 'Could not look up that code.');
        setInfo(null);
        return;
      }
      const data: DeviceInfo = await resp.json();
      if (!isCurrent()) return;
      setInfo(data);
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : 'Could not look up that code.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  // Auto-look up a code arriving via verification_uri_complete — once. It
  // used to re-fire whenever a manual lookup cleared the error, racing it.
  useEffect(() => {
    const prefilled = searchParams?.get('user_code');
    if (!prefilled || status !== 'authenticated' || prefilledLookupDoneRef.current) return;
    prefilledLookupDoneRef.current = true;
    void lookup(prefilled);
  }, [searchParams, status, lookup]);

  const decide = async (approve: boolean) => {
    setError(null);
    setLoading(true);
    try {
      const base = getBackendHttpBase();
      const resp = await fetch(`${base}/oauth/device/decision`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_code: code, approve }),
      });
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}));
        setError(e.error_description || e.error || 'Could not record your decision.');
        return;
      }
      setDecision(approve ? 'approved' : 'denied');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record your decision.');
    } finally {
      setLoading(false);
    }
  };

  const shell = (children: React.ReactNode) => (
    <Box
      style={{
        minHeight: '100vh',
        background: 'radial-gradient(ellipse 80% 60% at 50% -20%, rgba(59, 130, 246, 0.08), transparent 70%), #000',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Stack align="center" gap="xl" style={{ maxWidth: 420, width: '100%', padding: '0 20px' }}>
        <Group gap="xs" style={{ background: 'rgba(59,130,246,0.1)', borderRadius: 8, padding: '8px 16px', border: '1px solid rgba(59,130,246,0.2)' }}>
          <IconTerminal2 size={16} color="#3b82f6" />
          <Text size="sm" c="#3b82f6">Connect a Codebase CLI</Text>
        </Group>
        {children}
      </Stack>
    </Box>
  );

  if (status === 'loading' || status === 'unauthenticated') {
    return shell(<Loader size="md" color="blue" />);
  }

  if (decision === 'approved') {
    return shell(
      <Stack align="center" gap="md">
        <IconCheck size={48} color="#22c55e" />
        <Text size="lg" c="white" fw={600}>Device connected</Text>
        <Text size="sm" c="dimmed" ta="center">You can return to your terminal — the CLI is now signed in. This tab is safe to close.</Text>
      </Stack>,
    );
  }

  if (decision === 'denied') {
    return shell(
      <Stack align="center" gap="md">
        <IconX size={48} color="#ef4444" />
        <Text size="lg" c="white" fw={600}>Request denied</Text>
        <Text size="sm" c="dimmed" ta="center">No access was granted. You can close this tab.</Text>
      </Stack>,
    );
  }

  return shell(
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
        <Text size="lg" fw={600} c="white" ta="center">Authorize device</Text>

        {error && <Text size="sm" c="red" ta="center">{error}</Text>}

        {!info || info.expired || info.status !== 'pending' ? (
          <>
            {info?.expired && <Text size="sm" c="red" ta="center">That code has expired. Start again from the CLI.</Text>}
            {info && !info.expired && info.status !== 'pending' && (
              <Text size="sm" c="red" ta="center">That code was already used. Start again from the CLI.</Text>
            )}
            <Text size="sm" c="dimmed" ta="center">Enter the code shown in your terminal.</Text>
            <TextInput
              value={code}
              onChange={(e) => setCode(e.currentTarget.value.toUpperCase())}
              placeholder="XXXX-XXXX"
              size="md"
              styles={{ input: { background: '#0a0a0a', borderColor: 'rgba(255,255,255,0.1)', color: '#fff', textAlign: 'center', letterSpacing: 2, fontFamily: 'monospace' } }}
            />
            <Button
              size="md"
              color="blue"
              loading={loading}
              disabled={code.replace(/[^A-Za-z0-9]/g, '').length !== 8}
              onClick={() => lookup(code)}
            >
              Continue
            </Button>
          </>
        ) : (
          <>
            <Text size="sm" c="dimmed" ta="center">
              <Text span c="white" fw={600}>{info.client_name}</Text> is requesting access to your Codebase account.
            </Text>
            <Text size="xs" c="dimmed" tt="uppercase" fw={600}>Permissions</Text>
            <List
              spacing="xs"
              size="sm"
              center
              icon={<ThemeIcon color="blue" size={18} radius="xl"><IconShieldCheck size={12} /></ThemeIcon>}
              styles={{ itemLabel: { color: '#ccc' } }}
            >
              {info.scopes.map((s) => (
                <List.Item key={s}>{s}</List.Item>
              ))}
            </List>
            <Group grow mt="xs">
              <Button variant="outline" color="gray" loading={loading} onClick={() => decide(false)}
                styles={{ root: { borderColor: 'rgba(255,255,255,0.1)', color: '#ccc' } }}>
                Deny
              </Button>
              <Button color="blue" loading={loading} onClick={() => decide(true)}>
                Approve
              </Button>
            </Group>
            <Text size="xs" c="dimmed" ta="center">Only approve if you started this from a terminal you trust.</Text>
          </>
        )}
      </Stack>
    </Paper>,
  );
}
