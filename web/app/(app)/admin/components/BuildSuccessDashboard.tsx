'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Alert,
  Badge,
  Box,
  Button,
  Container,
  Drawer,
  Group,
  Loader,
  SegmentedControl,
  Stack,
  Switch,
  Table,
  Text,
  Title,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconX,
  IconDownload,
  IconFilter,
  IconArrowUp,
  IconArrowDown,
  IconMinus,
  IconLink,
  IconRefresh,
  IconSortAscending,
  IconSortDescending,
} from '@tabler/icons-react';
import { getBackendHttpBase } from '@/lib/backend';
import { pricingTokens } from '@/app/(app)/(shell)/settings/components/tokens';
import {
  formatRate,
  rateBadgeColor,
  outcomeColor,
  outcomeLabel,
  formatRelativeTime,
  formatDollars,
  formatTokens,
  toCsv,
  sparklinePoints,
  volumeBars,
  formatDeltaPp,
  buildShareUrl,
  makeRowComparator,
  fetchWithRetry,
  isLowSignal,
  wilsonInterval,
  type SortDirection,
} from './BuildSuccessDashboard.helpers';

type Bucket = {
  total: number;
  succeeded: number;
  rate: number;
  costMicrodollars?: number;
  inputTokens?: number;
  outputTokens?: number;
  costPerSuccessMicrodollars?: number | null;
};
type ModelRow = Bucket & { model: string };
type TemplateRow = Bucket & { template: string };
type OutcomeRow = { outcome: string; count: number; share: number };
type Totals = {
  costMicrodollars: number;
  inputTokens: number;
  outputTokens: number;
  costPerSuccessMicrodollars: number | null;
};
type RecentFailureRow = {
  timestamp: number;
  sessionId: string;
  userId: string;
  model: string;
  template: string;
  outcome: string;
  costMicrodollars: number;
  isQaSession: boolean;
};
type RecentFailuresResponse = {
  generatedAt: string;
  filter: {
    model: string | null;
    template: string | null;
    excludeQa: boolean;
    qaOnly: boolean;
  };
  rows: RecentFailureRow[];
};
type DailyPoint = {
  date: string;
  total: number;
  succeeded: number;
  rate: number;
  outcomes?: Record<string, number>;
};
type OffenderRow = {
  model: string;
  template: string;
  total: number;
  succeeded: number;
  rate: number;
};
type PreviousPeriod = {
  total: number;
  succeeded: number;
  rate: number;
  deltaPp: number | null;
};
type Response = {
  windowMs: number;
  generatedAt: string;
  filter?: {
    model: string | null;
    template: string | null;
    excludeQa?: boolean;
    qaOnly?: boolean;
  };
  byModel: ModelRow[];
  byTemplate: TemplateRow[];
  byOutcome?: OutcomeRow[];
  daily?: DailyPoint[];
  offenders?: OffenderRow[];
  total?: number;
  succeeded?: number;
  rate?: number;
  totals?: Totals | null;
  previous?: PreviousPeriod | null;
};

const WINDOWS: Array<{ label: string; value: string; ms: number }> = [
  { label: '24h', value: '24h', ms: 24 * 60 * 60 * 1000 },
  { label: '7d', value: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
  { label: '30d', value: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
];

function windowFromUrl(value: string | null): string {
  if (!value) return '7d';
  return WINDOWS.some((w) => w.value === value) ? value : '7d';
}

export function BuildSuccessDashboard() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const tokens = pricingTokens(isDark);

  const router = useRouter();
  const searchParams = useSearchParams();

  const [windowValue, setWindowValue] = useState<string>(() =>
    windowFromUrl(searchParams.get('window')),
  );
  const [modelFilter, setModelFilter] = useState<string | null>(() =>
    searchParams.get('model'),
  );
  const [templateFilter, setTemplateFilter] = useState<string | null>(() =>
    searchParams.get('template'),
  );
  const [compare, setCompare] = useState<boolean>(
    () => searchParams.get('compare') === '1',
  );
  // Default excludeQa=true so the rate the dashboard shows on first load is
  // the one ops cares about (production signal, not QA noise). The URL can
  // still opt in to including QA via ?excludeQa=0.
  const [excludeQa, setExcludeQa] = useState<boolean>(() => {
    const raw = searchParams.get('excludeQa');
    if (raw === null) return true;
    return raw === '1' || raw === 'true';
  });
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [shareCopied, setShareCopied] = useState(false);
  const [data, setData] = useState<Response | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [drillTarget, setDrillTarget] = useState<{
    model: string;
    template: string;
  } | null>(null);
  const [drillRows, setDrillRows] = useState<RecentFailureRow[] | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillError, setDrillError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const drillAbortRef = useRef<AbortController | null>(null);

  // Tick a minute-granularity clock so the "generated X ago" label stays fresh
  // without forcing a re-fetch.
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const selectedWindow = useMemo(
    () => WINDOWS.find((w) => w.value === windowValue) ?? WINDOWS[1]!,
    [windowValue],
  );

  const fetchData = useCallback(
    async (
      windowMs: number,
      filters: {
        model: string | null;
        template: string | null;
        compare: boolean;
        excludeQa: boolean;
      },
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      setError(null);
      const params = new URLSearchParams({ windowMs: String(windowMs) });
      if (filters.model) params.set('model', filters.model);
      if (filters.template) params.set('template', filters.template);
      if (filters.compare) params.set('compare', '1');
      if (filters.excludeQa) params.set('excludeQa', '1');
      const url = `${getBackendHttpBase()}/admin/dashboard/build-success?${params.toString()}`;
      try {
        // The httpOnly admin-passkey cookie set by the /admin gate is the
        // credential; the backend's checkAdminToken reads it directly.
        const res = await fetchWithRetry(
          url,
          { credentials: 'include', signal: controller.signal },
          { attempts: 3, baseDelayMs: 300 },
        );
        if (res.status === 401) {
          setError('Unauthorized — the admin passkey cookie is missing or expired. Re-open /admin with the passkey.');
          setData(null);
          return;
        }
        if (res.status === 503) {
          setError('Convex unavailable — generated API not reachable from backend.');
          setData(null);
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            message?: string;
          };
          setError(body.message || `Request failed (${res.status}).`);
          setData(null);
          return;
        }
        const body = (await res.json()) as Response;
        setData(body);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Network error');
        setData(null);
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
          abortRef.current = null;
        }
      }
    },
    [],
  );

  // Mirror window/filters into the URL so refresh + share preserve state.
  useEffect(() => {
    const params = new URLSearchParams(Array.from(searchParams.entries()));
    if (windowValue && windowValue !== '7d') params.set('window', windowValue);
    else params.delete('window');
    if (modelFilter) params.set('model', modelFilter);
    else params.delete('model');
    if (templateFilter) params.set('template', templateFilter);
    else params.delete('template');
    if (compare) params.set('compare', '1');
    else params.delete('compare');
    // excludeQa default is true — persist only when the user has flipped it
    // off so the URL stays clean for the common case.
    if (!excludeQa) params.set('excludeQa', '0');
    else params.delete('excludeQa');
    const next = params.toString();
    const current = searchParams.toString();
    if (next !== current) {
      router.replace(next ? `?${next}` : '?', { scroll: false });
    }
  }, [windowValue, modelFilter, templateFilter, compare, excludeQa, searchParams, router]);

  // Auto-fetch whenever window or filters change.
  useEffect(() => {
    fetchData(selectedWindow.ms, {
      model: modelFilter,
      template: templateFilter,
      compare,
      excludeQa,
    });
  }, [
    selectedWindow.ms,
    modelFilter,
    templateFilter,
    compare,
    excludeQa,
    fetchData,
  ]);

  // Auto-refresh on a 60s beat when enabled. Pauses while a tab is hidden so
  // we don't hammer Convex while ops is looking elsewhere.
  useEffect(() => {
    if (!autoRefresh) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchData(selectedWindow.ms, {
        model: modelFilter,
        template: templateFilter,
        compare,
        excludeQa,
      });
    };
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [
    autoRefresh,
    selectedWindow.ms,
    modelFilter,
    templateFilter,
    compare,
    excludeQa,
    fetchData,
  ]);

  // Abort any in-flight request on unmount to avoid setState-after-unmount.
  useEffect(() => () => abortRef.current?.abort(), []);

  // "R" triggers a refresh when the operator isn't typing in an input. Skip
  // when a modifier is held so browser shortcuts (reload, refresh tab) still
  // win.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'r' && e.key !== 'R') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      e.preventDefault();
      fetchData(selectedWindow.ms, {
        model: modelFilter,
        template: templateFilter,
        compare,
        excludeQa,
      });
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    selectedWindow.ms,
    modelFilter,
    templateFilter,
    compare,
    excludeQa,
    fetchData,
  ]);

  // Recent failures drill-down — fetch when a target is set.
  const openDrill = useCallback(
    (model: string, template: string) => {
      setDrillTarget({ model, template });
    },
    [],
  );
  const closeDrill = useCallback(() => {
    drillAbortRef.current?.abort();
    setDrillTarget(null);
    setDrillRows(null);
    setDrillError(null);
    setDrillLoading(false);
  }, []);

  useEffect(() => {
    if (!drillTarget) return;
    drillAbortRef.current?.abort();
    const controller = new AbortController();
    drillAbortRef.current = controller;
    const params = new URLSearchParams({
      windowMs: String(selectedWindow.ms),
      model: drillTarget.model,
      template: drillTarget.template,
      limit: '20',
    });
    if (excludeQa) params.set('excludeQa', '1');
    const url = `${getBackendHttpBase()}/admin/dashboard/recent-failures?${params.toString()}`;
    setDrillLoading(true);
    setDrillError(null);
    fetchWithRetry(url, { credentials: 'include', signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(body.message || `Request failed (${res.status})`);
        }
        return (await res.json()) as RecentFailuresResponse;
      })
      .then((body) => {
        if (drillAbortRef.current !== controller) return;
        setDrillRows(body.rows);
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        setDrillError(err instanceof Error ? err.message : 'Failed to load');
      })
      .finally(() => {
        if (drillAbortRef.current === controller) {
          setDrillLoading(false);
        }
      });
  }, [drillTarget, selectedWindow.ms, excludeQa]);

  const overall = useMemo(() => {
    if (!data) return null;
    const total =
      data.total ?? data.byModel.reduce((acc, r) => acc + r.total, 0);
    const succeeded =
      data.succeeded ?? data.byModel.reduce((acc, r) => acc + r.succeeded, 0);
    const rate = data.rate ?? (total === 0 ? 0 : succeeded / total);
    return { total, succeeded, rate };
  }, [data]);

  const generatedAtMs = useMemo(
    () => (data ? Date.parse(data.generatedAt) : null),
    [data],
  );

  const handleCopyLink = useCallback(async () => {
    if (typeof window === 'undefined') return;
    const url = buildShareUrl(window.location.origin, window.location.pathname, {
      window: windowValue,
      model: modelFilter,
      template: templateFilter,
      compare,
      excludeQa,
    });
    try {
      await navigator.clipboard.writeText(url);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 1500);
    } catch {
      // Clipboard write can fail on http in some browsers — fall back to
      // showing the URL so the operator can copy it manually.
      setError(`Copy failed. Share URL: ${url}`);
    }
  }, [windowValue, modelFilter, templateFilter, compare, excludeQa]);

  return (
    <Container size="lg" py={40} data-testid="build-success-dashboard">
      <Stack gap={32}>
        <Stack gap={6}>
          <Text
            size="10px"
            fw={700}
            tt="uppercase"
            c={tokens.accent}
            style={{ letterSpacing: '0.08em' }}
          >
            Admin · Q-30
          </Text>
          <Title order={1} size="1.75rem" fw={700} style={{ letterSpacing: '-0.01em' }}>
            Build Success Rate
          </Title>
          <Text size="sm" c="dimmed">
            QA-gate passing share per model and template. Operator-only; the /admin
            passkey cookie you already hold is the credential.
          </Text>
        </Stack>

        <Stack gap={20}>
          <Group justify="space-between" align="center" wrap="wrap">
            <SegmentedControl
              value={windowValue}
              onChange={setWindowValue}
              data={WINDOWS.map((w) => ({ label: w.label, value: w.value }))}
              aria-label="Time window"
            />
            <Group gap={8}>
              <Button
                variant={compare ? 'light' : 'subtle'}
                size="xs"
                color={compare ? 'blue' : 'gray'}
                onClick={() => setCompare((prev) => !prev)}
                aria-pressed={compare}
              >
                Compare
              </Button>
              <Button
                variant={autoRefresh ? 'light' : 'subtle'}
                size="xs"
                color={autoRefresh ? 'blue' : 'gray'}
                onClick={() => setAutoRefresh((prev) => !prev)}
                leftSection={<IconRefresh size={12} />}
                aria-pressed={autoRefresh}
              >
                {autoRefresh ? 'Auto 60s' : 'Auto off'}
              </Button>
              <Button
                variant="subtle"
                size="xs"
                onClick={() =>
                  fetchData(selectedWindow.ms, {
                    model: modelFilter,
                    template: templateFilter,
                    compare,
                    excludeQa,
                  })
                }
                disabled={loading}
                loading={loading}
              >
                Refresh
              </Button>
              <Tooltip label={shareCopied ? 'Copied' : 'Copy shareable link'}>
                <Button
                  variant="subtle"
                  size="xs"
                  color={shareCopied ? 'green' : 'gray'}
                  leftSection={<IconLink size={12} />}
                  onClick={handleCopyLink}
                >
                  {shareCopied ? 'Copied' : 'Share'}
                </Button>
              </Tooltip>
            </Group>
          </Group>

          <Group gap={16} wrap="wrap" align="center">
            <Switch
              label="Exclude QA sessions"
              size="xs"
              checked={excludeQa}
              onChange={(event) => setExcludeQa(event.currentTarget.checked)}
              aria-label="Toggle QA session exclusion"
              data-testid="qa-toggle"
            />
            <Text size="10px" c="dimmed" style={{ maxWidth: 280 }}>
              Default on so the headline rate reflects production signal
              rather than QA-tester traffic.
            </Text>
          </Group>

          {(modelFilter || templateFilter) && (
            <Group gap={6} wrap="wrap">
              <IconFilter size={14} color={tokens.labelMuted} />
              <Text size="xs" c="dimmed" mr={4}>
                Filters:
              </Text>
              {modelFilter && (
                <FilterChip
                  label="model"
                  value={modelFilter}
                  onClear={() => setModelFilter(null)}
                  tokens={tokens}
                />
              )}
              {templateFilter && (
                <FilterChip
                  label="template"
                  value={templateFilter}
                  onClear={() => setTemplateFilter(null)}
                  tokens={tokens}
                />
              )}
              <Button
                variant="subtle"
                size="compact-xs"
                color="gray"
                onClick={() => {
                  setModelFilter(null);
                  setTemplateFilter(null);
                }}
              >
                Clear all
              </Button>
            </Group>
          )}

          {error ? (
            <Alert color="red" title="Request failed" role="alert">
              {error}
            </Alert>
          ) : null}

          {loading && !data ? (
            <Group justify="center" py={40}>
              <Loader size="sm" />
            </Group>
          ) : null}

          {data ? (
            <>
              <Group gap={24} wrap="wrap">
                <SummaryStat
                  label="Total builds"
                  value={overall?.total.toLocaleString() ?? '0'}
                  tokens={tokens}
                />
                <SummaryStat
                  label="Succeeded"
                  value={overall?.succeeded.toLocaleString() ?? '0'}
                  tokens={tokens}
                />
                <SummaryStat
                  label="Overall rate"
                  value={overall ? formatRate(overall.rate, overall.total) : '—'}
                  delta={data.previous?.deltaPp ?? null}
                  deltaTooltip={
                    data.previous
                      ? `Prior window: ${formatRate(
                          data.previous.rate,
                          data.previous.total,
                        )} of ${data.previous.total.toLocaleString()} builds`
                      : undefined
                  }
                  tokens={tokens}
                />
                <SummaryStat
                  label="Generated"
                  value={
                    generatedAtMs ? formatRelativeTime(generatedAtMs, nowMs) : '—'
                  }
                  tooltip={
                    generatedAtMs ? new Date(generatedAtMs).toLocaleString() : undefined
                  }
                  tokens={tokens}
                />
              </Group>

              {data.totals ? (
                <Group gap={24} wrap="wrap">
                  <SummaryStat
                    label="Total spend"
                    value={formatDollars(data.totals.costMicrodollars)}
                    tokens={tokens}
                  />
                  <SummaryStat
                    label="$ per success"
                    value={formatDollars(data.totals.costPerSuccessMicrodollars)}
                    tooltip={
                      data.totals.costPerSuccessMicrodollars === null
                        ? 'Cost divided by successes — undefined with zero successes.'
                        : undefined
                    }
                    tokens={tokens}
                  />
                  <SummaryStat
                    label="Input tokens"
                    value={formatTokens(data.totals.inputTokens)}
                    tokens={tokens}
                  />
                  <SummaryStat
                    label="Output tokens"
                    value={formatTokens(data.totals.outputTokens)}
                    tokens={tokens}
                  />
                </Group>
              ) : null}

              {data.daily && data.daily.length > 0 ? (
                <TrendCard daily={data.daily} tokens={tokens} />
              ) : null}

              {data.daily && data.daily.length > 0 ? (
                <OutcomeTrendCard daily={data.daily} tokens={tokens} />
              ) : null}

              {data.byOutcome && data.byOutcome.length > 0 ? (
                <OutcomeCard outcomes={data.byOutcome} tokens={tokens} />
              ) : null}

              {data.offenders && data.offenders.length > 0 ? (
                <OffendersCard
                  offenders={data.offenders}
                  onDrill={(model, template) => openDrill(model, template)}
                  tokens={tokens}
                />
              ) : null}

              <RateTable
                heading="By model"
                rows={data.byModel.map((r) => ({ key: r.model, ...r }))}
                keyLabel="Model"
                activeKey={modelFilter}
                onToggleFilter={(key) =>
                  setModelFilter((prev) => (prev === key ? null : key))
                }
                csvColumns={[
                  { key: 'key', header: 'model' },
                  { key: 'total', header: 'total' },
                  { key: 'succeeded', header: 'succeeded' },
                  { key: 'rate', header: 'rate' },
                ]}
                loading={loading}
                tokens={tokens}
              />
              <RateTable
                heading="By template"
                rows={data.byTemplate.map((r) => ({ key: r.template, ...r }))}
                keyLabel="Template"
                activeKey={templateFilter}
                onToggleFilter={(key) =>
                  setTemplateFilter((prev) => (prev === key ? null : key))
                }
                csvColumns={[
                  { key: 'key', header: 'template' },
                  { key: 'total', header: 'total' },
                  { key: 'succeeded', header: 'succeeded' },
                  { key: 'rate', header: 'rate' },
                ]}
                loading={loading}
                tokens={tokens}
              />

              {overall?.total === 0 && !loading ? (
                <Alert color="gray" variant="light" title="No builds in this window">
                  <Text size="sm">
                    Either nothing ran, or your filters exclude every row. Widen the
                    window or clear filters to see more.
                  </Text>
                </Alert>
              ) : null}
            </>
          ) : null}
        </Stack>
      </Stack>
      <Drawer
        opened={!!drillTarget}
        onClose={closeDrill}
        position="right"
        size="md"
        title={
          drillTarget
            ? `Recent failures — ${drillTarget.model} × ${drillTarget.template}`
            : 'Recent failures'
        }
        padding="md"
      >
        {drillLoading ? (
          <Group justify="center" py={40}>
            <Loader size="sm" />
          </Group>
        ) : drillError ? (
          <Alert color="red" title="Load failed">
            {drillError}
          </Alert>
        ) : drillRows && drillRows.length === 0 ? (
          <Text size="sm" c="dimmed">
            No failures in this window for the selected pair.
          </Text>
        ) : drillRows ? (
          <Stack gap={8}>
            {drillRows.map((row) => (
              <Box
                key={`${row.sessionId}-${row.timestamp}`}
                p={10}
                style={{
                  background: tokens.cardBg,
                  border: `1px solid ${tokens.cardBorder}`,
                  borderRadius: tokens.radiusDense,
                }}
              >
                <Group justify="space-between" mb={4}>
                  <Text size="xs" fw={600}>
                    {outcomeLabel(row.outcome)}
                  </Text>
                  <Text size="10px" c="dimmed">
                    {new Date(row.timestamp).toLocaleString()}
                  </Text>
                </Group>
                <Group gap={8} wrap="wrap">
                  <Text ff="monospace" size="10px" c="dimmed">
                    session:{row.sessionId.slice(0, 12)}
                  </Text>
                  <Text ff="monospace" size="10px" c="dimmed">
                    user:{row.userId.slice(0, 12)}
                  </Text>
                  {row.isQaSession ? (
                    <Badge size="xs" color="yellow" variant="light">
                      QA
                    </Badge>
                  ) : null}
                </Group>
                <Text size="10px" c="dimmed" mt={4}>
                  Spend: {formatDollars(row.costMicrodollars)}
                </Text>
              </Box>
            ))}
          </Stack>
        ) : null}
      </Drawer>
    </Container>
  );
}

function SummaryStat({
  label,
  value,
  tooltip,
  delta,
  deltaTooltip,
  tokens,
}: {
  label: string;
  value: string;
  tooltip?: string;
  delta?: number | null;
  deltaTooltip?: string;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  const deltaInfo = delta === undefined ? null : formatDeltaPp(delta);
  const testId = `stat-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
  const body = (
    <Box
      p={16}
      data-testid={testId}
      style={{
        minWidth: 140,
        background: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: tokens.radiusDense,
      }}
    >
      <Text
        size="10px"
        fw={700}
        tt="uppercase"
        c={tokens.textMuted}
        style={{ letterSpacing: '0.08em' }}
      >
        {label}
      </Text>
      <Group gap={6} mt={4} align="baseline">
        <Text size="xl" fw={700} data-testid={`${testId}-value`}>
          {value}
        </Text>
        {deltaInfo && deltaInfo.sign !== 'unknown' ? (
          <DeltaBadge info={deltaInfo} tooltip={deltaTooltip} />
        ) : null}
      </Group>
    </Box>
  );
  return tooltip ? <Tooltip label={tooltip}>{body}</Tooltip> : body;
}

function DeltaBadge({
  info,
  tooltip,
}: {
  info: ReturnType<typeof formatDeltaPp>;
  tooltip?: string;
}) {
  const color =
    info.sign === 'up' ? '#22c55e' : info.sign === 'down' ? '#ef4444' : '#9ca3af';
  const Icon =
    info.sign === 'up' ? IconArrowUp : info.sign === 'down' ? IconArrowDown : IconMinus;
  const body = (
    <Group gap={2} style={{ color }}>
      <Icon size={12} />
      <Text size="11px" c={color} fw={600}>
        {info.label}
      </Text>
    </Group>
  );
  return tooltip ? <Tooltip label={tooltip}>{body}</Tooltip> : body;
}

function FilterChip({
  label,
  value,
  onClear,
  tokens,
}: {
  label: string;
  value: string;
  onClear: () => void;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  return (
    <Group
      gap={6}
      px={8}
      py={2}
      style={{
        background: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: 999,
      }}
    >
      <Text size="10px" c="dimmed" tt="uppercase" style={{ letterSpacing: '0.06em' }}>
        {label}
      </Text>
      <Text size="xs" ff="monospace">
        {value}
      </Text>
      <Button
        variant="subtle"
        size="compact-xs"
        color="gray"
        onClick={onClear}
        aria-label={`Clear ${label} filter`}
        px={4}
      >
        <IconX size={12} />
      </Button>
    </Group>
  );
}

function TrendCard({
  daily,
  tokens,
}: {
  daily: ReadonlyArray<DailyPoint>;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  const width = 560;
  const height = 120;
  const pad = 4;
  const spark = useMemo(() => sparklinePoints(daily, width, height, pad), [daily]);
  const bars = useMemo(() => volumeBars(daily, width, height, pad), [daily]);
  const totalBuilds = useMemo(
    () => daily.reduce((acc, p) => acc + p.total, 0),
    [daily],
  );
  const overallRate = useMemo(() => {
    if (totalBuilds === 0) return 0;
    const succeeded = daily.reduce((acc, p) => acc + p.succeeded, 0);
    return succeeded / totalBuilds;
  }, [daily, totalBuilds]);
  const lastNonEmpty = useMemo(
    () => [...daily].reverse().find((p) => p.total > 0) ?? null,
    [daily],
  );
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const hovered = hoverIdx !== null ? daily[hoverIdx] ?? null : null;

  // Invisible hotzones — wide columns across the full chart height that flip
  // `hoverIdx`. Nicer than binding onMouseOver to pixel-sized points because
  // empty days still hover legibly.
  const slot = width / Math.max(1, daily.length);
  const targetY = pad + (height - pad * 2) - (height - pad * 2) * 0.75;

  return (
    <Box
      p={16}
      style={{
        background: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: tokens.radiusCard,
      }}
    >
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <Stack gap={2}>
          <Text fw={600}>Daily success trend</Text>
          <Text size="xs" c="dimmed">
            {daily.length} day window · last day{' '}
            {lastNonEmpty
              ? `${formatRate(lastNonEmpty.rate, lastNonEmpty.total)} of ${lastNonEmpty.total} builds`
              : 'no builds'}
          </Text>
        </Stack>
        <Badge
          color={rateBadgeColor(overallRate, totalBuilds)}
          variant="light"
        >
          {formatRate(overallRate, totalBuilds)}
        </Badge>
      </Group>
      {spark.empty ? (
        <Text size="xs" c="dimmed" mt={12}>
          No builds in window.
        </Text>
      ) : (
        <Box
          mt={12}
          style={{ position: 'relative' }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            width="100%"
            height={height}
            role="img"
            aria-label={`Daily success rate over ${daily.length} days: ${formatRate(
              overallRate,
              totalBuilds,
            )} overall across ${totalBuilds.toLocaleString()} builds`}
            preserveAspectRatio="none"
          >
            {bars.map((b, i) => (
              <rect
                key={i}
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                fill={tokens.divider}
                opacity={hoverIdx === i ? 0.9 : 0.55}
              />
            ))}
            <line
              x1={0}
              x2={width}
              y1={targetY}
              y2={targetY}
              stroke={tokens.cardBorderHoverHighlighted ?? tokens.divider}
              strokeDasharray="2,3"
              opacity={0.6}
            />
            <polyline
              points={spark.points}
              fill="none"
              stroke={tokens.accent}
              strokeWidth={1.75}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {hoverIdx !== null ? (
              <line
                x1={pad + (hoverIdx / Math.max(1, daily.length - 1)) * (width - pad * 2)}
                x2={pad + (hoverIdx / Math.max(1, daily.length - 1)) * (width - pad * 2)}
                y1={0}
                y2={height}
                stroke={tokens.accent}
                strokeOpacity={0.35}
              />
            ) : null}
            {daily.map((_, i) => (
              <rect
                key={`hot-${i}`}
                x={i * slot}
                y={0}
                width={slot}
                height={height}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
                onFocus={() => setHoverIdx(i)}
                onBlur={() => setHoverIdx(null)}
                tabIndex={-1}
              />
            ))}
          </svg>
          {hovered ? (
            <Box
              role="tooltip"
              style={{
                position: 'absolute',
                top: 4,
                left: Math.min(
                  width - 170,
                  Math.max(0, (hoverIdx! / Math.max(1, daily.length - 1)) * width - 80),
                ),
                pointerEvents: 'none',
                background: tokens.cardBg,
                border: `1px solid ${tokens.cardBorder}`,
                borderRadius: tokens.radiusDense,
                padding: '4px 8px',
                minWidth: 160,
              }}
            >
              <Text size="10px" c="dimmed" tt="uppercase" style={{ letterSpacing: '0.06em' }}>
                {hovered.date}
              </Text>
              <Text size="xs" fw={600}>
                {formatRate(hovered.rate, hovered.total)}{' '}
                <Text component="span" c="dimmed" size="xs">
                  · {hovered.succeeded}/{hovered.total} builds
                </Text>
              </Text>
            </Box>
          ) : null}
          <Group justify="space-between" mt={4}>
            <Text size="10px" c="dimmed">
              {daily[0]?.date}
            </Text>
            <Text size="10px" c="dimmed">
              75% target
            </Text>
            <Text size="10px" c="dimmed">
              {daily[daily.length - 1]?.date}
            </Text>
          </Group>
        </Box>
      )}
    </Box>
  );
}

function OutcomeCard({
  outcomes,
  tokens,
}: {
  outcomes: ReadonlyArray<OutcomeRow>;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  const total = outcomes.reduce((acc, o) => acc + o.count, 0);
  return (
    <Box
      p={16}
      style={{
        background: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: tokens.radiusCard,
      }}
    >
      <Group justify="space-between" align="flex-start" wrap="wrap" mb={12}>
        <Text fw={600}>Outcome mix</Text>
        <Text size="xs" c="dimmed">
          {total.toLocaleString()} builds
        </Text>
      </Group>
      {total === 0 ? (
        <Text size="xs" c="dimmed">
          No builds in window.
        </Text>
      ) : (
        <>
          <Box
            style={{
              display: 'flex',
              height: 10,
              borderRadius: 999,
              overflow: 'hidden',
              background: tokens.divider,
            }}
            role="img"
            aria-label="Outcome distribution"
          >
            {outcomes.map((o) => (
              <Tooltip
                key={o.outcome}
                label={`${outcomeLabel(o.outcome)} · ${o.count} (${(o.share * 100).toFixed(1)}%)`}
              >
                <Box
                  style={{
                    width: `${Math.max(o.share * 100, 1.5)}%`,
                    background: outcomeColor(o.outcome),
                  }}
                />
              </Tooltip>
            ))}
          </Box>
          <Group gap={12} mt={12} wrap="wrap">
            {outcomes.map((o) => (
              <Group gap={6} key={o.outcome}>
                <Box
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 2,
                    background: outcomeColor(o.outcome),
                  }}
                />
                <Text size="xs">
                  {outcomeLabel(o.outcome)}{' '}
                  <Text component="span" size="xs" c="dimmed">
                    {o.count.toLocaleString()} · {(o.share * 100).toFixed(1)}%
                  </Text>
                </Text>
              </Group>
            ))}
          </Group>
        </>
      )}
    </Box>
  );
}

type SortKey =
  | 'key'
  | 'total'
  | 'succeeded'
  | 'rate'
  | 'costMicrodollars'
  | 'costPerSuccessMicrodollars';

type RateTableRow = {
  key: string;
  total: number;
  succeeded: number;
  rate: number;
  costMicrodollars?: number;
  costPerSuccessMicrodollars?: number | null;
};

function RateTable({
  heading,
  rows,
  keyLabel,
  activeKey,
  onToggleFilter,
  csvColumns,
  loading,
  tokens,
}: {
  heading: string;
  rows: RateTableRow[];
  keyLabel: string;
  activeKey: string | null;
  onToggleFilter: (key: string) => void;
  csvColumns: Array<{ key: string; header: string }>;
  loading?: boolean;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  const [sortKey, setSortKey] = useState<SortKey>('total');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const sorted = useMemo(() => {
    const cmp = makeRowComparator<(typeof rows)[number]>(sortKey, sortDir);
    return [...rows].sort(cmp);
  }, [rows, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(key);
    // Numeric columns feel natural descending first; the key column ascending.
    setSortDir(key === 'key' ? 'asc' : 'desc');
  };

  const downloadCsv = () => {
    if (typeof window === 'undefined') return;
    const csv = toCsv(sorted, csvColumns);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    a.download = `build-success-${keyLabel.toLowerCase()}-${ts}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <Box
      style={{
        background: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: tokens.radiusCard,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      <Group
        justify="space-between"
        align="center"
        p={16}
        style={{ borderBottom: `1px solid ${tokens.divider}` }}
      >
        <Text fw={600}>{heading}</Text>
        <Button
          variant="subtle"
          size="compact-xs"
          color="gray"
          leftSection={<IconDownload size={12} />}
          onClick={downloadCsv}
          disabled={sorted.length === 0}
        >
          CSV
        </Button>
      </Group>
      {sorted.length === 0 ? (
        <Box p={24}>
          <Text c="dimmed" size="sm">
            No data in window.
          </Text>
        </Box>
      ) : (
        <Box style={{ overflowX: 'auto', position: 'relative' }}>
          <Table
            verticalSpacing="sm"
            horizontalSpacing="md"
            aria-label={`${heading} table`}
          >
            <Table.Thead>
              <Table.Tr>
                <SortableTh
                  label={keyLabel}
                  sortKey="key"
                  activeKey={sortKey}
                  direction={sortDir}
                  onClick={toggleSort}
                />
                <SortableTh
                  label="Total"
                  sortKey="total"
                  activeKey={sortKey}
                  direction={sortDir}
                  onClick={toggleSort}
                  align="right"
                />
                <SortableTh
                  label="Succeeded"
                  sortKey="succeeded"
                  activeKey={sortKey}
                  direction={sortDir}
                  onClick={toggleSort}
                  align="right"
                />
                <SortableTh
                  label="Rate"
                  sortKey="rate"
                  activeKey={sortKey}
                  direction={sortDir}
                  onClick={toggleSort}
                  align="right"
                />
                <SortableTh
                  label="Spend"
                  sortKey="costMicrodollars"
                  activeKey={sortKey}
                  direction={sortDir}
                  onClick={toggleSort}
                  align="right"
                />
                <SortableTh
                  label="$/success"
                  sortKey="costPerSuccessMicrodollars"
                  activeKey={sortKey}
                  direction={sortDir}
                  onClick={toggleSort}
                  align="right"
                />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {sorted.map((row) => {
                const active = activeKey === row.key;
                return (
                  <Table.Tr
                    key={row.key}
                    onClick={() => onToggleFilter(row.key)}
                    onKeyDown={(e: React.KeyboardEvent<HTMLTableRowElement>) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onToggleFilter(row.key);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-pressed={active}
                    style={{
                      cursor: 'pointer',
                      background: active ? 'rgba(59,130,246,0.06)' : undefined,
                    }}
                    aria-label={`Toggle ${keyLabel.toLowerCase()} filter ${row.key}`}
                  >
                    <Table.Td>
                      <Text ff="monospace" size="sm" fw={active ? 600 : 400}>
                        {row.key}
                      </Text>
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      {row.total.toLocaleString()}
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      {row.succeeded.toLocaleString()}
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      <RateCell
                        succeeded={row.succeeded}
                        total={row.total}
                        rate={row.rate}
                      />
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      <Text size="sm">{formatDollars(row.costMicrodollars)}</Text>
                    </Table.Td>
                    <Table.Td style={{ textAlign: 'right' }}>
                      <Text size="sm">
                        {formatDollars(row.costPerSuccessMicrodollars ?? null)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
          {loading ? (
            <Box
              aria-hidden
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  'linear-gradient(180deg, rgba(7,7,10,0.02) 0%, rgba(7,7,10,0.12) 100%)',
                pointerEvents: 'none',
              }}
            />
          ) : null}
        </Box>
      )}
    </Box>
  );
}

function RateCell({
  succeeded,
  total,
  rate,
}: {
  succeeded: number;
  total: number;
  rate: number;
}) {
  const lowSignal = isLowSignal(succeeded, total);
  const ci = wilsonInterval(succeeded, total);
  const badge = (
    <Badge
      color={rateBadgeColor(rate, total)}
      variant="light"
      style={lowSignal ? { opacity: 0.7 } : undefined}
      rightSection={
        lowSignal && total > 0 ? (
          <Text component="span" size="10px" fw={600} ml={4}>
            ?
          </Text>
        ) : undefined
      }
    >
      {formatRate(rate, total)}
    </Badge>
  );
  if (!ci || total === 0) return badge;
  const tooltip = lowSignal
    ? `Low signal (n=${total}). 95% CI: ${(ci.lower * 100).toFixed(1)}%–${(ci.upper * 100).toFixed(1)}%.`
    : `95% CI: ${(ci.lower * 100).toFixed(1)}%–${(ci.upper * 100).toFixed(1)}% (n=${total}).`;
  return <Tooltip label={tooltip}>{badge}</Tooltip>;
}

function OutcomeTrendCard({
  daily,
  tokens,
}: {
  daily: ReadonlyArray<DailyPoint>;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  const width = 560;
  const height = 80;
  const pad = 4;
  const maxTotal = useMemo(
    () => daily.reduce((acc, p) => Math.max(acc, p.total), 0),
    [daily],
  );
  // Consistent ordering — success at the bottom so failures stack above and
  // the user reads "bad stuff growing" as upward pressure.
  const order = useMemo(() => {
    const keys = new Set<string>();
    for (const d of daily) {
      for (const k of Object.keys(d.outcomes ?? {})) keys.add(k);
    }
    const preferred = ['success', 'qa_failed', 'failed', 'rolled_back', 'aborted'];
    const rest = [...keys].filter((k) => !preferred.includes(k));
    return [...preferred.filter((k) => keys.has(k)), ...rest];
  }, [daily]);

  return (
    <Box
      p={16}
      style={{
        background: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: tokens.radiusCard,
      }}
    >
      <Group justify="space-between" align="flex-start" wrap="wrap" mb={8}>
        <Stack gap={2}>
          <Text fw={600}>Outcome mix per day</Text>
          <Text size="xs" c="dimmed">
            Stacked share over {daily.length} days — ops sees which bucket is growing.
          </Text>
        </Stack>
      </Group>
      {maxTotal === 0 ? (
        <Text size="xs" c="dimmed">
          No builds in window.
        </Text>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            width="100%"
            height={height}
            preserveAspectRatio="none"
            role="img"
            aria-label={`Daily outcome mix across ${daily.length} days`}
          >
            {daily.map((day, i) => {
              const slot = (width - pad * 2) / daily.length;
              const x = pad + i * slot + 1;
              const w = Math.max(1, slot - 2);
              const innerH = height - pad * 2;
              let yOffset = 0;
              return (
                <g key={day.date}>
                  {order.map((outcome) => {
                    const count = day.outcomes?.[outcome] ?? 0;
                    if (count === 0 || day.total === 0) return null;
                    // Normalize to share-of-day so every column fills the full
                    // height; opacity encodes volume so 1-build days don't
                    // look visually equal to 100-build days.
                    const segH = (count / day.total) * innerH;
                    const y = pad + yOffset;
                    yOffset += segH;
                    return (
                      <rect
                        key={outcome}
                        x={x}
                        y={y}
                        width={w}
                        height={segH}
                        fill={outcomeColor(outcome)}
                        opacity={0.35 + 0.65 * (day.total / maxTotal)}
                      >
                        <title>
                          {day.date} · {outcomeLabel(outcome)} · {count}/{day.total}
                        </title>
                      </rect>
                    );
                  })}
                </g>
              );
            })}
          </svg>
          <Group justify="space-between" mt={4}>
            <Text size="10px" c="dimmed">
              {daily[0]?.date}
            </Text>
            <Text size="10px" c="dimmed">
              {daily[daily.length - 1]?.date}
            </Text>
          </Group>
          <Group gap={12} mt={8} wrap="wrap">
            {order.map((o) => (
              <Group gap={4} key={o}>
                <Box
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 2,
                    background: outcomeColor(o),
                  }}
                />
                <Text size="10px" c="dimmed">
                  {outcomeLabel(o)}
                </Text>
              </Group>
            ))}
          </Group>
        </>
      )}
    </Box>
  );
}

function OffendersCard({
  offenders,
  onDrill,
  tokens,
}: {
  offenders: ReadonlyArray<OffenderRow>;
  onDrill: (model: string, template: string) => void;
  tokens: ReturnType<typeof pricingTokens>;
}) {
  return (
    <Box
      p={16}
      style={{
        background: tokens.cardBg,
        border: `1px solid ${tokens.cardBorder}`,
        borderRadius: tokens.radiusCard,
      }}
    >
      <Group justify="space-between" mb={8}>
        <Stack gap={2}>
          <Text fw={600}>Failure hotspots</Text>
          <Text size="xs" c="dimmed">
            Model × template pairs with the worst rate (min 5 builds). Click to drill in.
          </Text>
        </Stack>
      </Group>
      <Stack gap={4}>
        {offenders.map((o) => (
          <Group
            key={`${o.model}|${o.template}`}
            justify="space-between"
            role="button"
            tabIndex={0}
            onClick={() => onDrill(o.model, o.template)}
            onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onDrill(o.model, o.template);
              }
            }}
            aria-label={`Drill into ${o.model} on ${o.template}`}
            data-testid="offender-row"
            style={{
              cursor: 'pointer',
              padding: '8px 10px',
              borderRadius: tokens.radiusDense,
              background: tokens.cardBg,
              border: `1px solid ${tokens.cardBorder}`,
            }}
          >
            <Group gap={10}>
              <Text ff="monospace" size="sm">
                {o.model}
              </Text>
              <Text size="xs" c="dimmed">
                ×
              </Text>
              <Text ff="monospace" size="sm" c="dimmed">
                {o.template}
              </Text>
            </Group>
            <Group gap={12}>
              <Text size="xs" c="dimmed">
                {o.succeeded}/{o.total}
              </Text>
              <RateCell succeeded={o.succeeded} total={o.total} rate={o.rate} />
            </Group>
          </Group>
        ))}
      </Stack>
    </Box>
  );
}

function SortableTh({
  label,
  sortKey,
  activeKey,
  direction,
  onClick,
  align,
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey;
  direction: SortDirection;
  onClick: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = activeKey === sortKey;
  const Icon = direction === 'asc' ? IconSortAscending : IconSortDescending;
  return (
    <Table.Th
      style={{ textAlign: align ?? 'left', cursor: 'pointer', userSelect: 'none' }}
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <Group
        gap={4}
        justify={align === 'right' ? 'flex-end' : 'flex-start'}
        onClick={() => onClick(sortKey)}
        role="button"
        tabIndex={0}
        aria-label={`Sort by ${label}`}
        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick(sortKey);
          }
        }}
      >
        <span>{label}</span>
        {active ? <Icon size={12} aria-hidden /> : null}
      </Group>
    </Table.Th>
  );
}
