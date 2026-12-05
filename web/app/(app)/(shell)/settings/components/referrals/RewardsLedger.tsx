'use client';

import { Badge, Skeleton, Table, Text, Title, Tooltip } from '@mantine/core';
import { useLocale, useTranslations } from 'next-intl';
import { GlassCard } from './GlassCard';
import { ErrorState } from './ErrorState';
import { rewardColor, rewardLabel, timeAgo } from './helpers';
import type { useReferralRewards } from './useReferrals';

interface Props {
  rewards: ReturnType<typeof useReferralRewards>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function RewardsLedger({ rewards }: Props) {
  const t = useTranslations('settings.referrals.panel');
  const locale = useLocale();

  if (rewards.isLoading) {
    return (
      <GlassCard>
        <Skeleton height={28} width={160} mb="md" />
        <Skeleton height={80} />
      </GlassCard>
    );
  }

  if (rewards.isError) {
    return (
      <GlassCard>
        <ErrorState
          message={rewards.error instanceof Error ? rewards.error.message : undefined}
          onRetry={() => rewards.refetch()}
        />
      </GlassCard>
    );
  }

  // Hidden entirely when empty — credits panel is only useful with content.
  if (!rewards.data?.length) return null;

  return (
    <GlassCard>
      <Title order={4} mb="md">{t('rewards.title')}</Title>
      <Text size="xs" c="dimmed" mb="sm">{t('rewards.note')}</Text>
      <Table striped highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{t('rewards.headers.type')}</Table.Th>
            <Table.Th>{t('rewards.headers.credits')}</Table.Th>
            <Table.Th>{t('rewards.headers.status')}</Table.Th>
            <Table.Th>{t('rewards.headers.when')}</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rewards.data.map((r) => {
            const daysLeft = r.deferredUntil
              ? Math.max(0, Math.ceil((r.deferredUntil - Date.now()) / DAY_MS))
              : 0;
            return (
              <Table.Tr key={r._id}>
                <Table.Td>
                  <Badge variant="light" color={rewardColor(r.rewardType)} size="sm">
                    {rewardLabel(r, t)}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" fw={600} c={r.paidOut ? 'green' : 'dimmed'}>
                    {r.paidOut ? '+' : '~'}{r.creditsGranted.toLocaleString()}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {r.paidOut ? (
                    <Badge variant="filled" color="green" size="xs">{t('rewards.statuses.paid')}</Badge>
                  ) : r.deferredUntil ? (
                    <Tooltip label={t('rewards.vestsOn', { date: new Date(r.deferredUntil).toLocaleDateString(locale) })}>
                      <Badge variant="outline" color="yellow" size="xs">
                        {t('rewards.statuses.vesting', { days: daysLeft })}
                      </Badge>
                    </Tooltip>
                  ) : (
                    <Badge variant="outline" color="gray" size="xs">{t('rewards.statuses.pending')}</Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="sm" c="dimmed">{timeAgo(r.grantedAt, locale)}</Text>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </GlassCard>
  );
}
