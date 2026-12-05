'use client';

import { Badge, Skeleton, Table, Text, Title } from '@mantine/core';
import { useLocale, useTranslations } from 'next-intl';
import { GlassCard } from './GlassCard';
import { ErrorState } from './ErrorState';
import { eventColor, eventLabel, timeAgo } from './helpers';
import type { useReferralEvents } from './useReferrals';

interface Props {
  events: ReturnType<typeof useReferralEvents>;
}

export function EventsCard({ events }: Props) {
  const t = useTranslations('settings.referrals.panel');
  const locale = useLocale();

  return (
    <GlassCard>
      <Title order={4} mb="md">{t('events.title')}</Title>
      {events.isLoading ? (
        <Skeleton height={120} />
      ) : events.isError ? (
        <ErrorState
          message={events.error instanceof Error ? events.error.message : undefined}
          onRetry={() => events.refetch()}
        />
      ) : !events.data?.length ? (
        <Text c="dimmed" size="sm">{t('events.empty')}</Text>
      ) : (
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('events.headers.event')}</Table.Th>
              <Table.Th>{t('events.headers.when')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {events.data.map((e) => (
              <Table.Tr key={e._id}>
                <Table.Td>
                  <Badge variant="light" color={eventColor(e.eventType)} size="sm">
                    {eventLabel(e.eventType, t)}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="sm" c="dimmed">{timeAgo(e.timestamp, locale)}</Text>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </GlassCard>
  );
}
