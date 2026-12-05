'use client';

import type { ReactNode } from 'react';
import { ActionIcon, Group, SimpleGrid, Skeleton, Text } from '@mantine/core';
import {
  IconClick,
  IconCreditCard,
  IconServer,
  IconUsers,
} from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { GlassCard } from './GlassCard';
import { ErrorState } from './ErrorState';
import type { useReferralStats } from './useReferrals';

interface Props {
  stats: ReturnType<typeof useReferralStats>;
}

export function FunnelCounters({ stats }: Props) {
  const t = useTranslations('settings.referrals.panel.metrics');

  if (stats.isLoading) {
    return (
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} height={72} />)}
      </SimpleGrid>
    );
  }

  if (stats.isError) {
    return (
      <ErrorState
        variant="inline"
        message={stats.error instanceof Error ? stats.error.message : undefined}
        onRetry={() => stats.refetch()}
      />
    );
  }

  const data = stats.data;
  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }}>
      <FunnelCard icon={<IconClick size={20} />} label={t('clicks')} value={data?.clicks ?? 0} color="blue" />
      <FunnelCard icon={<IconUsers size={20} />} label={t('signups')} value={data?.signups ?? 0} color="violet" />
      <FunnelCard icon={<IconCreditCard size={20} />} label={t('conversions')} value={data?.conversions ?? 0} color="green" />
      <FunnelCard icon={<IconServer size={20} />} label={t('hosting')} value={data?.hostings ?? 0} color="orange" />
    </SimpleGrid>
  );
}

function FunnelCard({
  icon,
  label,
  value,
  color,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  color: string;
}) {
  return (
    <GlassCard compact>
      <Group gap="xs" mb={4}>
        <ActionIcon variant="light" color={color} size="sm" radius="xl" aria-hidden>
          {icon}
        </ActionIcon>
        <Text size="xs" c="dimmed" tt="uppercase" fw={600}>{label}</Text>
      </Group>
      <Text size="xl" fw={700}>{value.toLocaleString()}</Text>
    </GlassCard>
  );
}
