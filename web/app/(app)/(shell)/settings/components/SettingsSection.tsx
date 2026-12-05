'use client';

import { Stack, Text, useMantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';
import { PricingCard } from './PricingCard';
import { pricingTokens } from './tokens';

export function SettingsSection({
  title,
  description,
  variant = 'default',
  badge,
  children,
}: {
  title: string;
  description?: string;
  variant?: 'default' | 'highlighted' | 'danger';
  badge?: string;
  children: ReactNode;
}) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);

  return (
    <PricingCard variant={variant} badge={badge}>
      <Stack gap="md">
        <Stack gap={4}>
          <Text size="sm" fw={700} c={isDark ? 'white' : 'black'}>
            {title}
          </Text>
          {description ? (
            <Text size="xs" c={tokens.textMuted} style={{ lineHeight: 1.6 }}>
              {description}
            </Text>
          ) : null}
        </Stack>
        <div style={{ borderTop: `1px solid ${tokens.divider}`, paddingTop: 12 }}>
          {children}
        </div>
      </Stack>
    </PricingCard>
  );
}
