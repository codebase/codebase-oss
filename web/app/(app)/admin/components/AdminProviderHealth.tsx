'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { IconRefresh, IconCircleFilled } from '@tabler/icons-react';
import { backendFetch, getBackendHttpBase } from '@/lib/backend';

type ProviderStatus = {
  providerId: string;
  name: string;
  status: 'ok' | 'down' | 'degraded' | 'unknown';
  lastCheck: number | null;
  latencyMs: number | null;
  lastError: string | null;
  lastErrorTime: number | null;
  httpStatus: number | null;
  recentErrorCount: number;
  billingStatus: 'ok' | 'billing_error' | 'unknown';
  lastInferenceCheck: number | null;
  configured: boolean;
};

type HealthResponse = {
  status: string;
  providers: ProviderStatus[];
  timestamp: string;
};

const POLL_INTERVAL = 30_000;

function statusColor(status: string) {
  switch (status) {
    case 'ok': return 'teal';
    case 'degraded': return 'yellow';
    case 'down': return 'red';
    default: return 'gray';
  }
}

function statusDot(status: string) {
  switch (status) {
    case 'ok': return '#22c55e';
    case 'degraded': return '#eab308';
    case 'down': return '#ef4444';
    default: return '#71717a';
  }
}

function ago(ts: number | null): string {
  if (!ts) return 'never';
  const secs = Math.floor((Date.now() - ts) / 1000);
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  return `${Math.floor(secs / 3600)}h ago`;
}

export function AdminProviderHealth() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchHealth = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // The backend mounts this at /admin/... with no /api prefix — production
      // only sees one because nginx strips it. Resolving through the shared
      // base keeps dev (:3001 direct) and production (…/api) on one code path,
      // and backendFetch sends the codebase-admin-gate cookie checkAdminToken
      // reads.
      const res = await backendFetch(`${getBackendHttpBase()}/admin/dashboard/provider-health`);
      if (!res.ok) {
        setError(res.status === 401 ? 'Not authorized' : `HTTP ${res.status}`);
        setData(null);
        return;
      }
      const json = await res.json();
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'fetch failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchHealth();
    const timer = setInterval(fetchHealth, POLL_INTERVAL);
    return () => clearInterval(timer);
  }, [fetchHealth]);

  if (!data && !error && loading) {
    return (
      <Card withBorder radius="md">
        <Group gap="sm">
          <Loader size={16} />
          <Text size="sm" c="dimmed">Loading provider health…</Text>
        </Group>
      </Card>
    );
  }

  if (error && !data) {
    return (
      <Card withBorder radius="md">
        <Stack gap="xs">
          <Title order={4}>Provider Health</Title>
          <Text size="xs" c="red">{error}</Text>
          <Button size="xs" variant="subtle" onClick={fetchHealth}>Retry</Button>
        </Stack>
      </Card>
    );
  }

  const providers = data?.providers ?? [];
  const allOk = providers.every((p) => p.status === 'ok');
  const downCount = providers.filter((p) => p.status === 'down').length;
  const degradedCount = providers.filter((p) => p.status === 'degraded').length;

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Group gap="xs">
          <Title order={4}>Provider Health</Title>
          <Badge
            size="sm"
            color={allOk ? 'teal' : downCount > 0 ? 'red' : 'yellow'}
            variant="light"
          >
            {allOk ? 'All OK' : downCount > 0 ? `${downCount} down` : `${degradedCount} degraded`}
          </Badge>
        </Group>
        <Button
          size="xs"
          variant="subtle"
          leftSection={loading ? <Loader size={12} /> : <IconRefresh size={14} />}
          onClick={fetchHealth}
          disabled={loading}
        >
          Refresh
        </Button>
      </Group>

      {error && <Text size="xs" c="red">{error}</Text>}

      <SimpleGrid cols={{ base: 1, sm: 2, md: 3 }}>
        {providers.map((p) => (
          <Card key={p.providerId} withBorder radius="sm" padding="sm">
            <Group justify="space-between" mb={4}>
              <Group gap={6}>
                <IconCircleFilled size={10} style={{ color: statusDot(p.status) }} />
                <Text size="sm" fw={600}>{p.name}</Text>
              </Group>
              <Group gap={4}>
                {p.billingStatus === 'billing_error' && (
                  <Badge size="xs" color="red" variant="filled">$</Badge>
                )}
                <Badge size="xs" color={statusColor(p.status)} variant="light">
                  {p.status}
                </Badge>
              </Group>
            </Group>
            <Text size="xs" c="dimmed" ff="monospace">{p.providerId}</Text>
            <Group gap="lg" mt={6}>
              {p.latencyMs != null && (
                <Box>
                  <Text size="xs" c="dimmed">Latency</Text>
                  <Text size="xs" ff="monospace" fw={500}>
                    {p.latencyMs}ms
                  </Text>
                </Box>
              )}
              <Box>
                <Text size="xs" c="dimmed">Checked</Text>
                <Text size="xs" ff="monospace">{ago(p.lastCheck)}</Text>
              </Box>
              {p.recentErrorCount > 0 && (
                <Box>
                  <Text size="xs" c="dimmed">Errors (5m)</Text>
                  <Text size="xs" ff="monospace" c="red">{p.recentErrorCount}</Text>
                </Box>
              )}
            </Group>
            {p.lastError && (
              <Tooltip label={p.lastError} multiline w={300}>
                <Text size="xs" c="red" mt={4} lineClamp={1}>
                  {p.lastError}
                </Text>
              </Tooltip>
            )}
          </Card>
        ))}
      </SimpleGrid>

      {data?.timestamp && (
        <Text size="xs" c="dimmed" ta="right">
          Last update: {new Date(data.timestamp).toLocaleTimeString()}
        </Text>
      )}
    </Stack>
  );
}
