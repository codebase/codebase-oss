'use client';

import { Alert, Badge, Group, SimpleGrid, Stack, Text, useMantineColorScheme } from '@mantine/core';
import { IconInfoCircle } from '@tabler/icons-react';
import { SettingsSection } from './SettingsSection';
import { pricingTokens } from './tokens';

const TEAM_CONTROLS = [
  {
    title: 'Seats and invites',
    description: 'Invite, remove, and review pending teammates once organization accounts are enabled.',
  },
  {
    title: 'Roles and permissions',
    description: 'Reserve owner, admin, member, and viewer placement for workspace and project access.',
  },
  {
    title: 'Billing owner',
    description: 'Track which teammate manages invoices, payment method changes, and plan upgrades.',
  },
  {
    title: 'Shared credentials',
    description: 'Separate team-scoped service secrets from personal deploy credentials.',
  },
  {
    title: 'Team API keys',
    description: 'Prepare scoped automation keys owned by the team instead of a single user account.',
  },
  {
    title: 'Project ownership transfer',
    description: 'Move generated projects between personal and team ownership without losing audit history.',
  },
] as const;

export function TeamSettingsPanel() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);

  return (
    <Stack gap="lg">
      <SettingsSection
        title="Team workspace reservation"
        description="This page reserves the account, billing, credential, API-key, and project-transfer controls required before team accounts launch."
        badge="Reserved"
      >
        <Stack gap="md">
          <Alert
            color="blue"
            variant={isDark ? 'light' : 'outline'}
            icon={<IconInfoCircle size={16} />}
            title="Team accounts are not active yet"
          >
            Personal settings remain the source of truth today. These controls are intentionally read-only until seat billing, RBAC, shared credentials, and ownership transfer APIs are ready.
          </Alert>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            {TEAM_CONTROLS.map((control) => (
              <Stack
                key={control.title}
                gap={6}
                p="md"
                style={{
                  border: `1px solid ${tokens.cardBorder}`,
                  borderRadius: tokens.radiusDense,
                  backgroundColor: tokens.cardBg,
                }}
              >
                <Group justify="space-between" gap="xs" wrap="nowrap">
                  <Text size="sm" fw={700} c={tokens.text}>
                    {control.title}
                  </Text>
                  <Badge size="xs" variant={isDark ? 'light' : 'outline'} color="gray">
                    Planned
                  </Badge>
                </Group>
                <Text size="xs" c={tokens.textMuted} style={{ lineHeight: 1.6 }}>
                  {control.description}
                </Text>
              </Stack>
            ))}
          </SimpleGrid>
        </Stack>
      </SettingsSection>

      <SettingsSection
        title="Launch dependencies"
        description="Team settings stay reserved until these backend and billing contracts exist."
      >
        <Stack gap={8}>
          {[
            'Organization membership model with role-based access control.',
            'Team billing owner and invoice ownership in Stripe.',
            'Team-scoped encrypted credentials and API-key ownership.',
            'Project transfer workflow that preserves build, audit, referral, and billing records.',
          ].map((item) => (
            <Text key={item} size="sm" c={tokens.textMuted} style={{ lineHeight: 1.6 }}>
              {item}
            </Text>
          ))}
        </Stack>
      </SettingsSection>
    </Stack>
  );
}
