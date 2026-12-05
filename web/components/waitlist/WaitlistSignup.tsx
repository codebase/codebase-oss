'use client';

import { FormEvent, useState } from 'react';
import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { IconArrowRight, IconCheck } from '@tabler/icons-react';
import { getBackendHttpBase } from '@/lib/backend';

interface WaitlistSignupProps {
  // Attribution recorded with the entry, e.g. 'waitlist-page', 'cli-page'.
  source: string;
}

export function WaitlistSignup({ source }: WaitlistSignupProps) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (state === 'submitting') return;
    setState('submitting');
    try {
      const res = await fetch(`${getBackendHttpBase()}/waitlist`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, source }),
      });
      setState(res.ok ? 'done' : 'error');
    } catch {
      setState('error');
    }
  };

  if (state === 'done') {
    return (
      <Alert color="green" icon={<IconCheck size={18} />} title="You're on the list" data-testid="waitlist-success">
        Watch your inbox — waitlist members get founder invites first.
      </Alert>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      <Stack gap="xs">
        <Group gap="sm" wrap="nowrap" align="flex-start">
          <TextInput
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.currentTarget.value)}
            placeholder="you@company.com"
            aria-label="Email address"
            style={{ flex: 1 }}
            size="md"
          />
          <Button
            type="submit"
            size="md"
            radius="md"
            loading={state === 'submitting'}
            rightSection={<IconArrowRight size={16} />}
          >
            Join the waitlist
          </Button>
        </Group>
        {state === 'error' && (
          <Text size="sm" c="red">
            That didn&apos;t go through — check the address and try again.
          </Text>
        )}
        <Text size="xs" c="dimmed">
          One confirmation email, founder-wave invites after that. No spam, ever.
        </Text>
      </Stack>
    </form>
  );
}
