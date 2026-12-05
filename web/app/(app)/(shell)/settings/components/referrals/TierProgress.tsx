'use client';

import { Badge, Box, Group, Progress, SimpleGrid, Skeleton, Text, Title } from '@mantine/core';
import { IconTrophy } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { GlassCard } from './GlassCard';
import { ErrorState } from './ErrorState';
import { FALLBACK_TIERS, tierKey } from './helpers';
import type { TierDef } from './types';
import type { useReferralConfig, useReferralStats } from './useReferrals';

interface Props {
  stats: ReturnType<typeof useReferralStats>;
  config: ReturnType<typeof useReferralConfig>;
}

export function TierProgress({ stats, config }: Props) {
  const t = useTranslations('settings.referrals.panel.tiers');

  if (stats.isLoading) {
    return (
      <GlassCard>
        <Skeleton height={28} width={160} mb="md" />
        <Skeleton height={12} mb="sm" />
        <Skeleton height={60} />
      </GlassCard>
    );
  }

  if (stats.isError) {
    return (
      <GlassCard>
        <ErrorState
          message={stats.error instanceof Error ? stats.error.message : undefined}
          onRetry={() => stats.refetch()}
        />
      </GlassCard>
    );
  }

  const tier = stats.data?.tier ?? null;
  const nextTier = stats.data?.nextTier ?? null;
  const conversions = stats.data?.conversions ?? 0;
  const tierDefs = config.data?.tiers ?? FALLBACK_TIERS;

  const tierLabel = (item: TierDef) => {
    const key = tierKey(item);
    return key ? t(`labels.${key}`) : item.label;
  };

  const currentIdx = tier ? tierDefs.findIndex((td) => td.threshold === tier.threshold) : -1;
  const isMaxTier = currentIdx >= 0 && currentIdx >= tierDefs.length - 1;
  const hasStarted = conversions > 0 || tier !== null;
  const firstTier = tierDefs[0];
  const effectiveNext = nextTier ?? (hasStarted ? null : firstTier ?? null);

  const progress = effectiveNext
    ? Math.min(
      100,
      ((conversions - (tier?.threshold ?? 0)) / (effectiveNext.threshold - (tier?.threshold ?? 0))) * 100,
    )
    : isMaxTier
      ? 100
      : 0;

  return (
    <GlassCard>
      <Group justify="space-between" mb="xs">
        <Group gap="xs">
          <IconTrophy size={20} aria-hidden />
          <Title order={4}>{t('title')}</Title>
        </Group>
        {tier ? (
          <Badge color="yellow" variant="filled">{tierLabel(tier)}</Badge>
        ) : (
          <Badge color="gray" variant="light">{t('none')}</Badge>
        )}
      </Group>

      <Progress
        value={progress}
        size="lg"
        radius="md"
        color={hasStarted ? 'yellow' : 'gray'}
        mb="sm"
        animated={progress > 0 && progress < 100}
        aria-label={t('title')}
      />

      <Group justify="space-between">
        <Text size="sm" c="dimmed">{t('conversionCount', { count: conversions })}</Text>
        {isMaxTier ? (
          <Text size="sm" c="dimmed">{t('maxReached')}</Text>
        ) : effectiveNext ? (
          <Text size="sm" c="dimmed">
            {t('next', {
              label: tierLabel(effectiveNext),
              threshold: effectiveNext.threshold,
              credits: effectiveNext.bonusCredits.toLocaleString(),
            })}
          </Text>
        ) : (
          <Text size="sm" c="dimmed">{t('start')}</Text>
        )}
      </Group>

      <Box style={{ height: 1, background: 'rgba(255,255,255,0.05)', margin: '12px 0' }} />
      <SimpleGrid cols={{ base: 2, sm: tierDefs.length }} spacing="xs">
        {tierDefs.map((tierDef, i) => {
          const reached = i <= currentIdx;
          const isNext = !reached && (i === currentIdx + 1 || (!hasStarted && i === 0));
          return (
            <GlassCard
              compact
              key={tierDef.threshold}
              style={{
                padding: 8,
                border: `1px solid ${reached ? 'rgba(234, 179, 8, 0.4)' : isNext ? 'rgba(234, 179, 8, 0.15)' : 'rgba(128,128,128,0.15)'}`,
                backgroundColor: reached ? 'rgba(234, 179, 8, 0.06)' : undefined,
                opacity: reached || isNext ? 1 : 0.6,
              }}
            >
              <Group gap={4} mb={4}>
                <Badge size="xs" variant={reached ? 'filled' : 'outline'} color={reached ? 'yellow' : 'gray'}>
                  {tierLabel(tierDef)}
                </Badge>
              </Group>
              <Text size="10px" c="dimmed">{t('threshold', { count: tierDef.threshold })}</Text>
              <Text size="10px" c="dimmed" fw={600}>
                {t('bonusCredits', { credits: tierDef.bonusCredits.toLocaleString() })}
              </Text>
            </GlassCard>
          );
        })}
      </SimpleGrid>
    </GlassCard>
  );
}
