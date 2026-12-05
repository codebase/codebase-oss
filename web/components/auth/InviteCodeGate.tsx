'use client';

import { useState } from 'react';
import { Alert, Button, Stack, Text, TextInput } from '@mantine/core';
import { IconTicket, IconAlertCircle } from '@tabler/icons-react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';

export function useIsInviteOnly(): boolean | undefined {
  const settings = useQuery(api.invites.getLaunchMode, {});
  if (settings === undefined) return undefined;
  return settings.launchMode === 'invite-only';
}

interface InviteCodeGateProps {
  onValidated: () => void;
  initialCode?: string;
  compact?: boolean;
}

function inviteErrorMessage(error: string): string {
  if (error === 'invite_used') return 'This invite code has already been used.';
  if (error === 'invite_unavailable') return 'Invite verification is temporarily unavailable. Please try again.';
  return 'That invite code is not valid.';
}

export function InviteCodeGate({ onValidated, initialCode = '', compact = false }: InviteCodeGateProps) {
  const [code, setCode] = useState(initialCode);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const handleSubmit = async () => {
    setError(null);
    const normalized = code.trim().toLowerCase();
    if (!normalized) {
      setError('Please enter an invite code.');
      return;
    }

    setChecking(true);
    try {
      const response = await fetch('/api/invites/claim', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: normalized }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(inviteErrorMessage(body.error));
        return;
      }
      onValidated();
    } catch {
      setError('Invite verification is temporarily unavailable. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <Stack gap="sm">
      {!compact && (
        <Text size="sm" c="dimmed" ta="center">
          Enter your invite code to create a Codebase account.
        </Text>
      )}
      {error && (
        <Alert color="red" icon={<IconAlertCircle size={14} />} py={8}>
          {error}
        </Alert>
      )}
      <TextInput
        aria-label="Invite code"
        placeholder="Enter invite code"
        leftSection={<IconTicket size={16} />}
        value={code}
        onChange={(event) => { setCode(event.currentTarget.value); setError(null); }}
        onKeyDown={(event) => { if (event.key === 'Enter') void handleSubmit(); }}
        styles={{ input: { fontFamily: 'monospace', letterSpacing: 1 } }}
      />
      <Button
        onClick={() => void handleSubmit()}
        loading={checking}
        disabled={code.trim().length < 4}
      >
        Verify code
      </Button>
    </Stack>
  );
}
