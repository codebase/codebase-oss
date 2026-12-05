'use client';

import Link from 'next/link';
import { useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import { Badge, Card, Group, Stack, Text, Title } from '@mantine/core';
import { IconCircleCheck, IconInbox } from '@tabler/icons-react';
import { TONE_COLOR } from './AdminOps';
import {
  buildQueue,
  totalPending,
  type QueueCounts,
  type QueueKey,
} from './AdminOpsQueue.helpers';

type Summary = {
  counts: QueueCounts;
  atBound: QueueKey[];
  scanBound: number;
  slaDays: number;
};

/**
 * The operator surfaces each own a queue and none of them was visible from
 * Home. This is the index: what needs a human, worst first, with a link.
 */
export function AdminOpsQueue() {
  const externalId = useAdminCallerId();
  const data = useQuery(
    api.admin.opsQueue.summary,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as Summary | undefined;

  const items = data ? buildQueue(data.counts, data.atBound) : [];
  const pending = data ? totalPending(data.counts) : 0;
  const clear = !!data && items.length === 0;

  return (
    <Card
      padding="md"
      style={{
        background: clear ? 'rgba(34,197,94,0.04)' : 'rgba(239,68,68,0.05)',
        border: `1px solid ${clear ? 'rgba(34,197,94,0.2)' : 'rgba(239,68,68,0.25)'}`,
      }}
    >
      <Group justify="space-between" align="center" mb={items.length > 0 ? 'sm' : 0}>
        <Group gap={8}>
          {clear ? (
            <IconCircleCheck size={16} color={TONE_COLOR.positive} />
          ) : (
            <IconInbox size={16} color={TONE_COLOR.danger} />
          )}
          <Title order={5} m={0}>
            Needs attention
          </Title>
        </Group>
        {data && !clear && (
          <Badge size="sm" color="red" variant="light">
            {pending.toLocaleString()} waiting
          </Badge>
        )}
      </Group>

      {!externalId && (
        <Text size="sm" c="dimmed">
          Sign in with an operator account to load the queues.
        </Text>
      )}
      {externalId && data === undefined && (
        <Text size="sm" c="dimmed">
          Loading…
        </Text>
      )}

      {clear && (
        <Text size="sm" c="dimmed">
          Every operator queue is empty — no privacy requests, fraud flags, dead-lettered events,
          stuck payment webhooks, failed domains or deploys, or expired credentials awaiting a
          human.
        </Text>
      )}

      {items.length > 0 && (
        <Stack gap={6}>
          {items.map((item) => (
            <Group
              key={item.key}
              renderRoot={(props) => <Link href={item.href} {...props} />}
              justify="space-between"
              wrap="nowrap"
              gap="sm"
              style={{
                padding: '7px 10px',
                borderRadius: 6,
                textDecoration: 'none',
                background: 'rgba(255,255,255,0.03)',
                border: '1px solid rgba(255,255,255,0.05)',
              }}
            >
              <Stack gap={0} style={{ minWidth: 0 }}>
                <Text size="xs" fw={600} style={{ color: TONE_COLOR[item.tone] }}>
                  {item.label}
                </Text>
                <Text size="10px" c="dimmed">
                  {item.note}
                  {item.atBound && ` · at least — hit the ${data?.scanBound}-row read bound`}
                </Text>
              </Stack>
              <Text
                size="lg"
                fw={800}
                style={{ color: TONE_COLOR[item.tone], fontVariantNumeric: 'tabular-nums' }}
              >
                {item.atBound ? `${item.count}+` : item.count.toLocaleString()}
              </Text>
            </Group>
          ))}
        </Stack>
      )}
    </Card>
  );
}
