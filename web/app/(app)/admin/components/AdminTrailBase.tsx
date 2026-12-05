'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Container,
  Drawer,
  Group,
  Loader,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconActivityHeartbeat,
  IconAlertTriangle,
  IconDatabase,
  IconDownload,
  IconExternalLink,
  IconPlayerStop,
  IconRefresh,
  IconSearch,
  IconServer,
  IconUser,
  IconX,
} from '@tabler/icons-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
} from 'recharts';
import { getBackendHttpBase } from '@/lib/backend';
import { pricingTokens } from '@/app/(app)/(shell)/settings/components/tokens';
import {
  fetchWithRetry,
  formatRelativeTime,
} from './BuildSuccessDashboard.helpers';

type TrailbaseProjectSummary = {
  id: string | null;
  uuid: string | null;
  name: string;
  fullName: string | null;
  userId: string | null;
  sessionId: string | null;
  createdAt: string | null;
  completedAt: string | null;
  status: string | null;
  type: string | null;
  scaffoldId: string | null;
  path: string | null;
};

type TrailbaseRow = {
  appId: string | null;
  projectId: string | null;
  trailbaseProvisioned: boolean;
  mode: string;
  status: 'healthy' | 'unhealthy' | 'unknown' | 'not_provisioned' | string;
  port: number | null;
  host: string | null;
  url: string | null;
  publicUrl: string | null;
  healthUrl: string | null;
  healthStatusCode: number | null;
  healthError: string | null;
  startedAt: number | string | null;
  startedAtMs: number | null;
  startedAtIso: string | null;
  ageMs: number | null;
  project: TrailbaseProjectSummary | null;
};

type RollingWindow = {
  label: string;
  ms: number;
  provisioned: number;
};

type TrendBucket = {
  dayStart: number;
  date: string;
  provisioned: number;
};

type TrailbaseResponse = {
  generatedAt: string;
  filter: {
    includeHealth: boolean;
    limit: number;
    mode: string;
    status: string;
    q: string | null;
    userId: string | null;
  };
  windows: {
    daily: RollingWindow;
    weekly: RollingWindow;
    monthly: RollingWindow;
  };
  trend: TrendBucket[];
  totals: {
    projects: number;
    provisioned: number;
    notProvisioned: number;
    orphanBackends: number;
    healthy: number;
    unhealthy: number;
    unknown: number;
    single: number;
    control: number;
    otherMode: number;
    stale: number;
    unhealthyOld: number;
    totalRows: number;
    returnedRows: number;
    allProjects: number;
    allTrailbaseBackends: number;
  };
  rows: TrailbaseRow[];
  warnings?: string[];
};

const MODE_OPTIONS = [
  { label: 'All', value: 'all' },
  { label: 'Single', value: 'single' },
  { label: 'Control', value: 'control' },
  { label: 'None', value: 'none' },
];

const STATUS_OPTIONS = [
  { label: 'All statuses', value: 'all' },
  { label: 'Healthy', value: 'healthy' },
  { label: 'Unhealthy', value: 'unhealthy' },
  { label: 'Unknown', value: 'unknown' },
  { label: 'No backend', value: 'not_provisioned' },
];

function statusColor(status: string): string {
  switch (status) {
    case 'healthy':
      return 'teal';
    case 'unhealthy':
      return 'red';
    case 'not_provisioned':
      return 'gray';
    default:
      return 'yellow';
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'healthy':
      return 'Healthy';
    case 'unhealthy':
      return 'Unhealthy';
    case 'not_provisioned':
      return 'No backend';
    case 'unknown':
      return 'Unknown';
    default:
      return status;
  }
}

function compactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '0';
  return value.toLocaleString('en-US');
}

function workspaceHref(row: TrailbaseRow): string | null {
  const projectKey = row.project?.uuid || row.project?.id;
  return projectKey ? `/workspace/${projectKey}` : null;
}

function formatStarted(row: TrailbaseRow, nowMs: number): string {
  if (!row.startedAtMs) return 'Not provisioned';
  return formatRelativeTime(row.startedAtMs, nowMs);
}

function copyableUrlLabel(value: string | null): string {
  if (!value) return 'N/A';
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname === '/' ? '' : url.pathname}`;
  } catch {
    return value;
  }
}

export function AdminTrailBase() {
  const { colorScheme } = useMantineColorScheme();
  const tokens = pricingTokens(colorScheme === 'dark');

  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState<string | null>(null);
  const [mode, setMode] = useState('all');
  const [status, setStatus] = useState('all');
  const [userIdFilter, setUserIdFilter] = useState<string | null>(null);
  const [userIdInput, setUserIdInput] = useState('');
  const [includeHealth, setIncludeHealth] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [data, setData] = useState<TrailbaseResponse | null>(null);
  const [selected, setSelected] = useState<TrailbaseRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [stoppingAppId, setStoppingAppId] = useState<string | null>(null);
  const [stopError, setStopError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const trimmed = searchInput.trim();
      setQuery(trimmed.length > 0 ? trimmed : null);
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const fetchData = useCallback(
    async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);

      const params = new URLSearchParams({
        includeHealth: includeHealth ? '1' : '0',
        mode,
        status,
        limit: '100',
      });
      if (query) params.set('q', query);
      if (userIdFilter) params.set('userId', userIdFilter);

      try {
        // The httpOnly admin-passkey cookie set by the /admin gate is the
        // credential; the backend's checkAdminToken reads it directly.
        const res = await fetchWithRetry(
          `${getBackendHttpBase()}/admin/dashboard/trailbase/projects?${params.toString()}`,
          { credentials: 'include', signal: controller.signal },
          { attempts: 2, baseDelayMs: 250 },
        );

        if (res.status === 401) {
          setError('Unauthorized. The admin passkey cookie is missing or expired; re-open /admin with the passkey.');
          setData(null);
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { message?: string };
          setError(body.message || `Request failed (${res.status}).`);
          setData(null);
          return;
        }

        const body = (await res.json()) as TrailbaseResponse;
        setData(body);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Network error');
        setData(null);
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setLoading(false);
        }
      }
    },
    [includeHealth, mode, query, status, userIdFilter],
  );

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchData();
    }, 30_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchData]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const generatedAtMs = useMemo(
    () => (data ? Date.parse(data.generatedAt) : null),
    [data],
  );

  const handleStopBackend = useCallback(
    async (appId: string) => {
      if (!appId) return;
      const ok =
        typeof window !== 'undefined'
          ? window.confirm(
              `Stop TrailBase backend "${appId}"? The user's preview will go down until they trigger a new build.`,
            )
          : true;
      if (!ok) return;
      setStoppingAppId(appId);
      setStopError(null);
      try {
        const res = await fetch(
          `${getBackendHttpBase()}/admin/dashboard/trailbase/projects/${encodeURIComponent(
            appId,
          )}/stop`,
          { method: 'POST', credentials: 'include' },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { message?: string };
          setStopError(body.message || `Stop failed (${res.status}).`);
          return;
        }
        setSelected(null);
        await fetchData();
      } catch (err) {
        setStopError(err instanceof Error ? err.message : 'Network error');
      } finally {
        setStoppingAppId(null);
      }
    },
    [fetchData],
  );

  const handleExportCsv = () => {
    if (!data) return;
    const header = [
      'project',
      'projectId',
      'userId',
      'sessionId',
      'appId',
      'mode',
      'status',
      'startedAtIso',
      'publicUrl',
      'host',
      'port',
      'healthStatusCode',
    ];
    const escape = (value: unknown): string => {
      if (value === null || value === undefined) return '';
      const s = String(value);
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const body = data.rows.map((row) =>
      [
        row.project?.name ?? '',
        row.project?.id ?? '',
        row.project?.userId ?? '',
        row.project?.sessionId ?? '',
        row.appId ?? '',
        row.mode,
        row.status,
        row.startedAtIso ?? '',
        row.publicUrl ?? '',
        row.host ?? '',
        row.port === null ? '' : String(row.port),
        row.healthStatusCode === null ? '' : String(row.healthStatusCode),
      ]
        .map(escape)
        .join(','),
    );
    const csv = [header.join(','), ...body].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `trailbase-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const applyUserFilter = () => {
    const trimmed = userIdInput.trim();
    setUserIdFilter(trimmed.length > 0 ? trimmed : null);
  };

  const clearUserFilter = () => {
    setUserIdFilter(null);
    setUserIdInput('');
  };

  return (
    <Container size="xl" py={32} data-testid="trailbase-admin">
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap">
          <Stack gap={4}>
            <Group gap={8}>
              <IconDatabase size={18} color={tokens.accent} />
              <Text size="10px" fw={700} tt="uppercase" c={tokens.accent}>
                Admin / TrailBase
              </Text>
            </Group>
            <Title order={1} size="1.75rem" fw={700}>
              TrailBase Admin
            </Title>
          </Stack>

          <Group gap="xs" wrap="wrap">
            <Switch
              size="xs"
              label="Health checks"
              checked={includeHealth}
              onChange={(event) => setIncludeHealth(event.currentTarget.checked)}
            />
            <Button
              variant={autoRefresh ? 'light' : 'subtle'}
              size="xs"
              color={autoRefresh ? 'blue' : 'gray'}
              leftSection={<IconActivityHeartbeat size={14} />}
              onClick={() => setAutoRefresh((prev) => !prev)}
            >
              {autoRefresh ? 'Auto 30s' : 'Auto off'}
            </Button>
            <Tooltip label="Refresh inventory">
              <ActionIcon
                variant="subtle"
                aria-label="Refresh inventory"
                onClick={() => fetchData()}
                loading={loading}
              >
                <IconRefresh size={16} />
              </ActionIcon>
            </Tooltip>
          </Group>
        </Group>

        <Stack gap="md">
          <Group gap="sm" align="center" wrap="wrap">
            <TextInput
              value={searchInput}
              onChange={(event) => setSearchInput(event.currentTarget.value)}
              placeholder="Search projects, users, sessions, URLs"
              leftSection={<IconSearch size={14} />}
              rightSection={
                searchInput ? (
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    aria-label="Clear search"
                    onClick={() => setSearchInput('')}
                  >
                    <IconX size={14} />
                  </ActionIcon>
                ) : null
              }
              styles={{ root: { flex: '1 1 280px' } }}
            />
            <SegmentedControl
              value={mode}
              onChange={setMode}
              data={MODE_OPTIONS}
              aria-label="TrailBase mode"
            />
            <Select
              value={status}
              onChange={(value) => setStatus(value || 'all')}
              data={STATUS_OPTIONS}
              allowDeselect={false}
              aria-label="TrailBase status"
              w={170}
            />
            <TextInput
              value={userIdInput}
              onChange={(event) => setUserIdInput(event.currentTarget.value)}
              placeholder="Filter by userId…"
              leftSection={<IconUser size={14} />}
              onKeyDown={(event) => {
                if (event.key === 'Enter') applyUserFilter();
              }}
              rightSection={
                userIdFilter ? (
                  <ActionIcon
                    size="sm"
                    variant="subtle"
                    aria-label="Clear user filter"
                    onClick={clearUserFilter}
                  >
                    <IconX size={14} />
                  </ActionIcon>
                ) : null
              }
              w={220}
            />
            {userIdInput.trim() && userIdInput.trim() !== userIdFilter ? (
              <Button size="xs" variant="light" onClick={applyUserFilter}>
                Apply user
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="subtle"
              leftSection={<IconDownload size={14} />}
              onClick={handleExportCsv}
              disabled={!data || data.rows.length === 0}
            >
              Export CSV
            </Button>
          </Group>

          {data && (data.totals.stale > 0 || data.totals.unhealthyOld > 0) ? (
            <Alert
              color={data.totals.unhealthyOld > 0 ? 'red' : 'yellow'}
              title="Resource warnings"
              icon={<IconAlertTriangle size={16} />}
            >
              <Group gap="lg" wrap="wrap">
                {data.totals.unhealthyOld > 0 ? (
                  <Group gap={6}>
                    <Badge color="red" variant="light">
                      {data.totals.unhealthyOld}
                    </Badge>
                    <Text size="sm">unhealthy &gt; 1h — likely wasting resources</Text>
                    <Button
                      size="xs"
                      variant="subtle"
                      onClick={() => setStatus('unhealthy')}
                    >
                      Filter unhealthy
                    </Button>
                  </Group>
                ) : null}
                {data.totals.stale > 0 ? (
                  <Group gap={6}>
                    <Badge color="yellow" variant="light">
                      {data.totals.stale}
                    </Badge>
                    <Text size="sm">healthy &gt; 24h uptime — forgotten preview?</Text>
                  </Group>
                ) : null}
              </Group>
            </Alert>
          ) : null}

          {stopError ? (
            <Alert color="red" title="Stop failed" role="alert">
              {stopError}
            </Alert>
          ) : null}

          {error ? (
            <Alert color="red" title="Request failed" role="alert">
              {error}
            </Alert>
          ) : null}

          {data?.warnings && data.warnings.length > 0 ? (
            <Alert color="yellow" title="Inventory warnings" icon={<IconAlertTriangle size={16} />}>
              {data.warnings.join(', ')}
            </Alert>
          ) : null}

          {loading && !data ? (
            <Group justify="center" py={48}>
              <Loader size="sm" />
            </Group>
          ) : null}

          {data ? (
            <>
              <SimpleGrid cols={{ base: 1, xs: 2, lg: 5 }} spacing="sm">
                <KpiCard
                  label="Daily rolling"
                  value={compactNumber(data.windows.daily.provisioned)}
                  detail={data.windows.daily.label}
                  icon={<IconServer size={18} />}
                  tokens={tokens}
                />
                <KpiCard
                  label="Weekly rolling"
                  value={compactNumber(data.windows.weekly.provisioned)}
                  detail={data.windows.weekly.label}
                  icon={<IconServer size={18} />}
                  tokens={tokens}
                />
                <KpiCard
                  label="Monthly rolling"
                  value={compactNumber(data.windows.monthly.provisioned)}
                  detail={data.windows.monthly.label}
                  icon={<IconServer size={18} />}
                  tokens={tokens}
                />
                <KpiCard
                  label="Healthy"
                  value={compactNumber(data.totals.healthy)}
                  detail={`${compactNumber(data.totals.unhealthy)} unhealthy`}
                  icon={<IconActivityHeartbeat size={18} />}
                  tokens={tokens}
                />
                <KpiCard
                  label="No backend"
                  value={compactNumber(data.totals.notProvisioned)}
                  detail={`${compactNumber(data.totals.provisioned)} provisioned`}
                  icon={<IconDatabase size={18} />}
                  tokens={tokens}
                />
              </SimpleGrid>

              {data.trend && data.trend.length > 0 ? (
                <Card withBorder radius="md" p="md">
                  <Group justify="space-between" mb="xs">
                    <Stack gap={0}>
                      <Title order={5} m={0}>
                        Provisioning trend (30d)
                      </Title>
                      <Text size="xs" c="dimmed">
                        Daily count of backends created — bucketed by project
                        createdAt
                      </Text>
                    </Stack>
                    <Badge variant="light" color="blue">
                      {compactNumber(
                        data.trend.reduce((s, b) => s + b.provisioned, 0),
                      )}{' '}
                      in window
                    </Badge>
                  </Group>
                  <Box style={{ height: 110 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.trend}>
                        <XAxis
                          dataKey="date"
                          hide
                        />
                        <RTooltip
                          contentStyle={{
                            background: '#0a0a0f',
                            border: '1px solid rgba(255,255,255,0.1)',
                            fontSize: 11,
                          }}
                          formatter={(v: unknown) => [String(v), 'provisioned']}
                          labelFormatter={(label) => `day ${label}`}
                        />
                        <Bar dataKey="provisioned" fill="#60a5fa" />
                      </BarChart>
                    </ResponsiveContainer>
                  </Box>
                </Card>
              ) : null}

              <Card withBorder radius="md" p={0}>
                <Group justify="space-between" p="md" wrap="wrap">
                  <Stack gap={2}>
                    <Title order={3} size="1rem">
                      Project Inventory
                    </Title>
                    <Text size="xs" c="dimmed">
                      {compactNumber(data.totals.returnedRows)} of {compactNumber(data.totals.totalRows)} rows
                      {generatedAtMs ? ` / generated ${formatRelativeTime(generatedAtMs, nowMs)}` : ''}
                    </Text>
                  </Stack>
                  <Group gap="xs">
                    <Badge variant="light" color="blue">
                      {compactNumber(data.totals.allProjects)} projects
                    </Badge>
                    <Badge variant="light" color="grape">
                      {compactNumber(data.totals.orphanBackends)} orphan backends
                    </Badge>
                  </Group>
                </Group>

                <Table.ScrollContainer minWidth={900}>
                  <Table striped highlightOnHover verticalSpacing="sm">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Project</Table.Th>
                        <Table.Th>App ID</Table.Th>
                        <Table.Th>Mode</Table.Th>
                        <Table.Th>Health</Table.Th>
                        <Table.Th>Started</Table.Th>
                        <Table.Th>TrailBase URL</Table.Th>
                        <Table.Th ta="right">Actions</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {data.rows.map((row) => {
                        const href = workspaceHref(row);
                        return (
                          <Table.Tr
                            key={`${row.project?.id || 'orphan'}:${row.appId || 'none'}`}
                            onClick={() => setSelected(row)}
                            style={{ cursor: 'pointer' }}
                          >
                            <Table.Td>
                              <Stack gap={2}>
                                <Text size="sm" fw={600}>
                                  {row.project?.name || 'Orphan TrailBase backend'}
                                </Text>
                                <Group gap={6} wrap="wrap">
                                  {row.project?.type ? (
                                    <Badge size="xs" variant="light" color="gray">
                                      {row.project.type}
                                    </Badge>
                                  ) : null}
                                  {row.project?.status ? (
                                    <Text size="10px" c="dimmed">
                                      {row.project.status}
                                    </Text>
                                  ) : null}
                                </Group>
                              </Stack>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" ff="monospace">
                                {row.appId || 'N/A'}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Badge size="sm" variant="light" color={row.mode === 'none' ? 'gray' : 'blue'}>
                                {row.mode}
                              </Badge>
                            </Table.Td>
                            <Table.Td>
                              <Badge size="sm" variant="light" color={statusColor(row.status)}>
                                {statusLabel(row.status)}
                              </Badge>
                            </Table.Td>
                            <Table.Td>
                              <Tooltip
                                label={row.startedAtIso ? new Date(row.startedAtIso).toLocaleString() : 'Not provisioned'}
                              >
                                <Text size="xs" c="dimmed">
                                  {formatStarted(row, nowMs)}
                                </Text>
                              </Tooltip>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" ff="monospace" lineClamp={1}>
                                {copyableUrlLabel(row.publicUrl)}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Group justify="flex-end" gap={4} wrap="nowrap">
                                {href ? (
                                  <Tooltip label="Open workspace">
                                    <ActionIcon
                                      component={Link}
                                      href={href}
                                      variant="subtle"
                                      aria-label="Open workspace"
                                      onClick={(event) => event.stopPropagation()}
                                    >
                                      <IconExternalLink size={15} />
                                    </ActionIcon>
                                  </Tooltip>
                                ) : null}
                                {row.publicUrl ? (
                                  <Tooltip label="Open TrailBase URL">
                                    <ActionIcon
                                      component="a"
                                      href={row.publicUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      variant="subtle"
                                      aria-label="Open TrailBase URL"
                                      onClick={(event) => event.stopPropagation()}
                                    >
                                      <IconDatabase size={15} />
                                    </ActionIcon>
                                  </Tooltip>
                                ) : null}
                              </Group>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </Table.ScrollContainer>

                {data.rows.length === 0 ? (
                  <Box p="lg">
                    <Text size="sm" c="dimmed">
                      No projects match the current filters.
                    </Text>
                  </Box>
                ) : null}
              </Card>
            </>
          ) : null}
        </Stack>
      </Stack>

      <Drawer
        opened={!!selected}
        onClose={() => setSelected(null)}
        position="right"
        size="lg"
        padding="md"
        title={selected?.project?.name || selected?.appId || 'TrailBase project'}
      >
        {selected ? (
          <Stack gap="md">
            <Group gap="xs" wrap="wrap">
              <Badge variant="light" color={statusColor(selected.status)}>
                {statusLabel(selected.status)}
              </Badge>
              <Badge variant="light" color={selected.mode === 'none' ? 'gray' : 'blue'}>
                {selected.mode}
              </Badge>
              {selected.project?.type ? (
                <Badge variant="light" color="gray">
                  {selected.project.type}
                </Badge>
              ) : null}
            </Group>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <Detail label="Project ID" value={selected.project?.id || selected.projectId} mono />
              <Detail label="Workspace UUID" value={selected.project?.uuid} mono />
              <Detail label="User" value={selected.project?.userId} mono />
              <Detail label="Session" value={selected.project?.sessionId} mono />
              <Detail label="Created" value={selected.project?.createdAt ? new Date(selected.project.createdAt).toLocaleString() : null} />
              <Detail label="Started" value={selected.startedAtIso ? new Date(selected.startedAtIso).toLocaleString() : null} />
              <Detail label="Host" value={selected.host} mono />
              <Detail label="Port" value={selected.port === null ? null : String(selected.port)} mono />
            </SimpleGrid>

            <Stack gap="xs">
              <Detail label="Public URL" value={selected.publicUrl} mono />
              <Detail label="Internal URL" value={selected.url} mono />
              <Detail label="Health URL" value={selected.healthUrl} mono />
              {selected.healthStatusCode !== null ? (
                <Detail label="Health status code" value={String(selected.healthStatusCode)} mono />
              ) : null}
              {selected.healthError ? (
                <Alert color="red" title="Health error">
                  {selected.healthError}
                </Alert>
              ) : null}
              {selected.project?.path ? (
                <Detail label="Project path" value={selected.project.path} mono />
              ) : null}
            </Stack>

            <Group gap="xs" wrap="wrap">
              {workspaceHref(selected) ? (
                <Button
                  component={Link}
                  href={workspaceHref(selected)!}
                  leftSection={<IconExternalLink size={14} />}
                  variant="light"
                >
                  Open workspace
                </Button>
              ) : null}
              {selected.project?.userId ? (
                <Button
                  component={Link}
                  href={`/admin/users?u=${encodeURIComponent(selected.project.userId)}`}
                  leftSection={<IconUser size={14} />}
                  variant="light"
                  color="gray"
                >
                  Open user
                </Button>
              ) : null}
              {selected.publicUrl ? (
                <Button
                  component="a"
                  href={selected.publicUrl}
                  target="_blank"
                  rel="noreferrer"
                  leftSection={<IconDatabase size={14} />}
                  variant="light"
                  color="gray"
                >
                  Open TrailBase
                </Button>
              ) : null}
              {selected.appId && selected.trailbaseProvisioned ? (
                <Button
                  leftSection={<IconPlayerStop size={14} />}
                  variant="light"
                  color="red"
                  loading={stoppingAppId === selected.appId}
                  onClick={() => handleStopBackend(selected.appId as string)}
                >
                  Stop backend
                </Button>
              ) : null}
            </Group>
          </Stack>
        ) : null}
      </Drawer>
    </Container>
  );
}

function KpiCard({
  label,
  value,
  detail,
  icon,
  tokens,
}: {
  label: string;
  value: string;
  detail: string;
  icon: React.ReactNode;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  return (
    <Card withBorder radius="md" p="md">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <Stack gap={4}>
          <Text size="xs" c="dimmed" fw={600}>
            {label}
          </Text>
          <Title order={3} size="1.45rem" fw={700}>
            {value}
          </Title>
          <Text size="11px" c="dimmed">
            {detail}
          </Text>
        </Stack>
        <Box c={tokens.accent}>{icon}</Box>
      </Group>
    </Card>
  );
}

function Detail({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string | null | undefined;
  mono?: boolean;
}) {
  return (
    <Box
      p="sm"
      style={{
        border: '1px solid rgba(148, 163, 184, 0.22)',
        borderRadius: 8,
      }}
    >
      <Text size="10px" tt="uppercase" c="dimmed" fw={700}>
        {label}
      </Text>
      <Text size="sm" ff={mono ? 'monospace' : undefined} style={{ wordBreak: 'break-word' }}>
        {value || 'N/A'}
      </Text>
    </Box>
  );
}
