'use client';

import { Tooltip, UnstyledButton, Text } from '@mantine/core';
import { IconCoins } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { trpc } from '@/lib/trpc';
import {
  normalizeCreditBalanceForDisplay,
  preferredCreditBalanceSource,
  type RawCreditBalance,
} from '@/components/layout/userMenuUsage';
import { creditChipState, type CreditChipTone } from './creditChipState';

const TONE_COLOR: Record<CreditChipTone, string> = {
  ok: 'var(--mantine-color-dimmed)',
  low: 'var(--mantine-color-yellow-6)',
  empty: 'var(--mantine-color-red-6)',
};

/**
 * Always-visible balance for signed-in users. The workspace never showed
 * what a build costs or how much is left (launch T1.1); denials arrived
 * as surprises. Reads the same reactive account-settings billing payload
 * as the shell's user menu, so it updates the moment a debit lands.
 *
 * Renders nothing for anonymous visitors and while loading.
 */
export function CreditBalanceChip({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const { data: session, status } = useSession();
  const userId = status === 'authenticated' ? (session?.user?.id || session?.user?.email || null) : null;

  const accountSettings = useQuery(api.accountSettings.get, userId ? { externalId: userId } : 'skip');
  const { data: creditsData } = trpc.credits.balance.useQuery(undefined, {
    enabled: Boolean(userId) && accountSettings === null,
    retry: false,
  });

  if (!userId) return null;
  const source = preferredCreditBalanceSource(
    accountSettings?.billing as RawCreditBalance | undefined,
    undefined,
    creditsData as RawCreditBalance | undefined,
  );
  if (!source) return null;

  const state = creditChipState(normalizeCreditBalanceForDisplay(source));
  const color = TONE_COLOR[state.tone];

  return (
    <Tooltip label={state.detail} position={compact ? 'right' : 'top'} withArrow multiline maw={260}>
      <UnstyledButton
        onClick={() => router.push('/settings/billing')}
        aria-label={`Credits: ${state.label}. ${state.detail}`}
        data-testid="credit-balance-chip"
        data-tone={state.tone}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          width: compact ? 28 : '100%',
          height: compact ? 28 : undefined,
          padding: compact ? 0 : '6px 10px',
          borderRadius: compact ? 6 : 8,
          color,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <IconCoins size={compact ? 15 : 14} />
        {!compact && (
          <Text size="xs" fw={600} style={{ color }}>
            {state.label}
          </Text>
        )}
      </UnstyledButton>
    </Tooltip>
  );
}
