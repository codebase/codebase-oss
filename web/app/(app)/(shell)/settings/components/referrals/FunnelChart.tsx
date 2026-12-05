'use client';

import { useMemo } from 'react';
import { Skeleton, Text, Title } from '@mantine/core';
import { useTranslations } from 'next-intl';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GlassCard } from './GlassCard';
import { ErrorState } from './ErrorState';
import type { useReferralEvents } from './useReferrals';

interface Props {
  events: ReturnType<typeof useReferralEvents>;
}

interface DayBucket {
  date: string;
  label: string;
  clicks: number;
  signups: number;
  conversions: number;
  hosting: number;
}

const DAYS = 60;

export function FunnelChart({ events }: Props) {
  const t = useTranslations('settings.referrals.panel.chart');
  const eventList = events.data ?? [];

  const data = useMemo<DayBucket[]>(() => {
    const dayMap = new Map<string, Omit<DayBucket, 'date' | 'label'>>();
    for (const e of eventList) {
      const day = new Date(e.timestamp).toISOString().split('T')[0]!;
      const bucket = dayMap.get(day) ?? { clicks: 0, signups: 0, conversions: 0, hosting: 0 };
      if (e.eventType === 'click') bucket.clicks++;
      else if (e.eventType === 'signup') bucket.signups++;
      else if (e.eventType === 'conversion') bucket.conversions++;
      else if (e.eventType === 'hosting') bucket.hosting++;
      dayMap.set(day, bucket);
    }

    const result: DayBucket[] = [];
    const now = new Date();
    for (let i = DAYS - 1; i >= 0; i--) {
      const dt = new Date(now);
      dt.setDate(dt.getDate() - i);
      const key = dt.toISOString().split('T')[0]!;
      const entry = dayMap.get(key);
      result.push({
        date: key,
        label: `${dt.getMonth() + 1}/${dt.getDate()}`,
        clicks: entry?.clicks ?? 0,
        signups: entry?.signups ?? 0,
        conversions: entry?.conversions ?? 0,
        hosting: entry?.hosting ?? 0,
      });
    }
    return result;
  }, [eventList]);

  const hasData = data.some((d) => d.clicks + d.signups + d.conversions + d.hosting > 0);

  return (
    <GlassCard>
      <Title order={4} mb="md">{t('title')}</Title>
      {events.isLoading ? (
        <Skeleton height={220} />
      ) : events.isError ? (
        <ErrorState
          message={events.error instanceof Error ? events.error.message : undefined}
          onRetry={() => events.refetch()}
        />
      ) : !hasData ? (
        <Text size="xs" c="dimmed" ta="center" py="xl">{t('empty')}</Text>
      ) : (
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.15)" />
            <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
            <YAxis tick={{ fontSize: 10 }} allowDecimals={false} />
            <RTooltip contentStyle={{ backgroundColor: '#1a1a2e', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 8, fontSize: 12 }} />
            <Legend />
            <Line type="monotone" dataKey="clicks" stroke="#3b82f6" strokeWidth={2} dot={false} name={t('series.clicks')} />
            <Line type="monotone" dataKey="signups" stroke="#8b5cf6" strokeWidth={2} dot={false} name={t('series.signups')} />
            <Line type="monotone" dataKey="conversions" stroke="#22c55e" strokeWidth={2} dot={false} name={t('series.conversions')} />
            <Line type="monotone" dataKey="hosting" stroke="#f59e0b" strokeWidth={2} dot={false} name={t('series.hosting')} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </GlassCard>
  );
}
