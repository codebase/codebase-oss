'use client';

import { useMemo } from 'react';
import { Stack, Text } from '@mantine/core';
import { useTranslations } from 'next-intl';
import { EventsCard } from './referrals/EventsCard';
import { FunnelChart } from './referrals/FunnelChart';
import { FunnelCounters } from './referrals/FunnelCounters';
import { NetworkCard } from './referrals/NetworkCard';
import { ReferralCodeCard } from './referrals/ReferralCodeCard';
import { RewardsLedger } from './referrals/RewardsLedger';
import { ShareCard } from './referrals/ShareCard';
import { TierProgress } from './referrals/TierProgress';
import {
  useReferralConfig,
  useReferralEvents,
  useReferralGraph,
  useReferralRewards,
  useReferralStats,
} from './referrals/useReferrals';

function resolveAppOrigin(): string {
  if (typeof window !== 'undefined') return window.location.origin;
  return process.env.NEXT_PUBLIC_APP_URL || 'https://codebase.design';
}

/**
 * Referral program content panel — renders inside the settings tab shell.
 * Composes subcomponents in `./referrals/` and shares React Query state.
 */
export function ReferralsPanel({ userId }: { userId: string | undefined }) {
  const t = useTranslations('settings.referrals.panel');
  const stats = useReferralStats(userId);
  const events = useReferralEvents(userId);
  const rewards = useReferralRewards(userId);
  const config = useReferralConfig();
  const graph = useReferralGraph(userId);

  const shareUrl = useMemo(() => {
    const code = stats.data?.code;
    return code ? `${resolveAppOrigin()}/?ref=${code}` : '';
  }, [stats.data?.code]);

  if (!userId) {
    return <Text c="dimmed" size="sm">{t('authRequired')}</Text>;
  }

  return (
    <Stack gap="xl">
      <ReferralCodeCard userId={userId} stats={stats} shareUrl={shareUrl} />
      {stats.data?.code && <ShareCard shareUrl={shareUrl} />}
      <FunnelCounters stats={stats} />
      <FunnelChart events={events} />
      <TierProgress stats={stats} config={config} />
      <EventsCard events={events} />
      <RewardsLedger rewards={rewards} />
      <NetworkCard graph={graph} />
    </Stack>
  );
}
