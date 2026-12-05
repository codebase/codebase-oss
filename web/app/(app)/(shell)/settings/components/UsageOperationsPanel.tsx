'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Table,
  Text,
  useMantineColorScheme,
} from '@mantine/core';
import { IconAlertCircle, IconRefresh } from '@tabler/icons-react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { backendFetch, getBackendHttpBase } from '@/lib/backend';
import { SettingsSection } from './SettingsSection';
import { pricingTokens } from './tokens';

type QueueSnapshot = {
  active: number;
  waiting: number;
  delayed: number;
  completed: number;
  failed: number;
  updatedAt: number;
};

function formatTimestamp(value?: number | null): string {
  if (!value) return 'Not recorded';
  return new Date(value).toLocaleString();
}

function formatScope(scope: string): string {
  return scope
    .split('.')
    .map((part) => part.replace(/[_-]/g, ' '))
    .join(' / ');
}

function formatTokens(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (value >= 10) return String(Math.floor(value));
  return value.toFixed(1).replace(/\.0$/, '');
}

function describeQueue(queue: QueueSnapshot | null): string {
  if (!queue) return 'Queue snapshot unavailable.';
  if (queue.waiting > 0) {
    return `${queue.waiting} build${queue.waiting === 1 ? '' : 's'} waiting for an available worker right now.`;
  }
  if (queue.active > 0) {
    return `${queue.active} build${queue.active === 1 ? '' : 's'} currently running with no waiting backlog.`;
  }
  if (queue.delayed > 0) {
    return `${queue.delayed} delayed retry job${queue.delayed === 1 ? '' : 's'} currently parked outside the active queue.`;
  }
  return 'No active build backlog right now.';
}

export function UsageOperationsPanel({
  userId,
  isBypassSession,
}: {
  userId: string;
  isBypassSession: boolean;
}) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);
  const shellBorder = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  const surface = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.95)';
  const mutedSurface = isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)';
  const rateLimitSummary = useQuery(
    api.rateLimits.usageSummary,
    isBypassSession || !userId ? 'skip' : { userId },
  );

  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [queueLoading, setQueueLoading] = useState(!isBypassSession);
  const [queueRevision, setQueueRevision] = useState(0);

  useEffect(() => {
    if (isBypassSession || !userId) {
      setQueue(null);
      setQueueError(null);
      setQueueLoading(false);
      return;
    }

    let disposed = false;

    async function loadQueue() {
      setQueueLoading(true);
      setQueueError(null);

      try {
        const response = await backendFetch(`${getBackendHttpBase()}/api/settings/usage-queue`);
        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${response.status})`);
        }

        if (!disposed) {
          setQueue(data.queue ?? null);
        }
      } catch (err) {
        if (!disposed) {
          setQueueError(err instanceof Error ? err.message : 'Unable to load build queue snapshot.');
          setQueue(null);
        }
      } finally {
        if (!disposed) {
          setQueueLoading(false);
        }
      }
    }

    void loadQueue();

    return () => {
      disposed = true;
    };
  }, [isBypassSession, queueRevision, userId]);

  const trackedScopes = rateLimitSummary?.summary.trackedScopes ?? 0;
  const deniedCount = rateLimitSummary?.summary.deniedCount ?? 0;
  const scopesWithDenials = rateLimitSummary?.summary.scopesWithDenials ?? 0;

  return (
    <SettingsSection
      title="Operational telemetry"
      description="Live rate-limit buckets and build queue pressure grounded in the current backend state."
    >
      <Stack gap="lg">
        {isBypassSession ? (
          <Alert color="yellow" title="Preview mode">
            Operational telemetry is disabled in settings preview mode because it depends on authenticated queue and limiter state.
          </Alert>
        ) : null}

        <SimpleGrid cols={{ base: 1, md: 4 }} spacing="md">
          {[
            {
              label: 'Tracked buckets',
              value: trackedScopes,
              helper: 'Current distributed limiter scopes',
              color: tokens.accent,
            },
            {
              label: '24h denials',
              value: deniedCount,
              helper: 'Recent rate-limit audit rows',
              color: '#d97706',
            },
            {
              label: 'Active builds',
              value: queue?.active ?? 0,
              helper: 'Workers processing builds now',
              color: '#2563eb',
            },
            {
              label: 'Waiting builds',
              value: queue?.waiting ?? 0,
              helper: 'Backlog still queued',
              color: queue?.waiting ? '#dc2626' : '#16a34a',
            },
          ].map((card) => (
            <Box
              key={card.label}
              style={{
                padding: '14px',
                borderRadius: 12,
                border: `1px solid ${shellBorder}`,
                backgroundColor: surface,
              }}
            >
              <Text size="xs" c="dimmed" tt="uppercase" fw={600} style={{ letterSpacing: '0.08em' }}>
                {card.label}
              </Text>
              <Text size="1.8rem" fw={800} mt={8} style={{ color: card.color }}>
                {card.value}
              </Text>
              <Text size="xs" c="dimmed" mt={6} style={{ lineHeight: 1.5 }}>
                {card.helper}
              </Text>
            </Box>
          ))}
        </SimpleGrid>

        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              Build queue snapshot
            </Text>
            <Text size="sm" c="dimmed" style={{ lineHeight: 1.6, maxWidth: 720 }}>
              {describeQueue(queue)}
            </Text>
            <Text size="xs" c="dimmed">
              Last refreshed: {queueLoading ? 'Loading...' : formatTimestamp(queue?.updatedAt)}
            </Text>
          </Stack>

          <Button
            variant="light"
            leftSection={<IconRefresh size={14} />}
            loading={queueLoading}
            onClick={() => setQueueRevision((current) => current + 1)}
          >
            Refresh snapshot
          </Button>
        </Group>

        {queueError ? (
          <Alert color="red" title="Queue snapshot unavailable" icon={<IconAlertCircle size={16} />}>
            {queueError}
          </Alert>
        ) : null}

        {rateLimitSummary === undefined && !isBypassSession ? (
          <Group gap="xs">
            <Loader size="xs" color={tokens.accent} />
            <Text size="sm" c="dimmed">
              Loading distributed rate-limit buckets...
            </Text>
          </Group>
        ) : null}

        <Box
          style={{
            padding: '14px',
            borderRadius: 12,
            border: `1px solid ${shellBorder}`,
            backgroundColor: mutedSurface,
          }}
        >
          <Group justify="space-between" align="center" wrap="wrap" mb="sm">
            <Text size="sm" fw={600}>
              Rate-limit buckets
            </Text>
            <Badge color={scopesWithDenials > 0 ? 'yellow' : 'blue'} variant="light">
              {deniedCount} denied in 24h
            </Badge>
          </Group>

          <Text size="sm" c="dimmed" mb="md" style={{ lineHeight: 1.6 }}>
            These rows are sourced from the live distributed limiter. They show the bucket state currently persisted for this account plus 24-hour denial counts from the audit trail.
          </Text>

          {rateLimitSummary && rateLimitSummary.scopes.length > 0 ? (
            <Table highlightOnHover withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Scope</Table.Th>
                  <Table.Th>Available tokens</Table.Th>
                  <Table.Th>24h denials</Table.Th>
                  <Table.Th>Last bucket update</Table.Th>
                  <Table.Th>Last denial</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rateLimitSummary.scopes.map((scope) => (
                  <Table.Tr key={scope.scope}>
                    <Table.Td>
                      <Text size="sm" fw={600}>
                        {formatScope(scope.scope)}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {scope.scope}
                      </Text>
                    </Table.Td>
                    <Table.Td>{formatTokens(scope.availableTokens)}</Table.Td>
                    <Table.Td>{scope.deniedCount}</Table.Td>
                    <Table.Td>{formatTimestamp(scope.updatedAt)}</Table.Td>
                    <Table.Td>{formatTimestamp(scope.lastDeniedAt)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          ) : (
            <Alert color="blue" title="No limiter rows yet">
              No distributed rate-limit bucket state has been recorded for this account yet. Unlimited tiers and untouched scopes will remain absent until the backend writes a bucket row.
            </Alert>
          )}
        </Box>
      </Stack>
    </SettingsSection>
  );
}
