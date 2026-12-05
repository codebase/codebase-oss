'use client';

import { useEffect, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import {
  Alert,
  Badge,
  Code,
  Group,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { IconAlertTriangle, IconRoute } from '@tabler/icons-react';
import { useAdminParam } from './useAdminViewState';
import {
  OpsCard,
  OpsGate,
  OpsHeader,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  TONE_COLOR,
  type Tone,
  fmtAge,
} from './AdminOps';
import {
  formatInputCohortDetail,
  formatCountMap,
  formatModelLatency,
  formatModelQa,
  formatRoutingReasons,
  routerWindowRefreshKey,
  type InputCohort as InputCohortMetrics,
} from './routerHealthFormat';

const WINDOWS = ['15m', '1h', '24h', '7d'] as const;
const TRAFFIC_CLASSES = ['organic', 'all', 'qa'] as const;
const WINDOW_MS: Record<(typeof WINDOWS)[number], number> = {
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

type Latency = {
  samples: number;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
};

type RouterSummary = {
  generatedAt: number;
  windowMs: number;
  trafficClass: (typeof TRAFFIC_CLASSES)[number];
  scannedReceipts: number;
  receiptLimit: number;
  truncated: boolean;
  authoritative: boolean;
  sessionCount: number;
  status: 'waiting' | 'healthy' | 'warning' | 'critical';
  alerts: Array<{ name: string; severity: 'warning' | 'critical'; message: string }>;
  metrics: {
    authoritative: boolean;
    receiptLimit: number;
    total: number;
    ok: number;
    errors: number;
    availability: number;
    timeouts: number;
    malformed: number;
    disagreements: number;
    invariantViolations: number;
    capacityOverflows: number;
    providerFallbacks: number;
    qaPassed: number;
    qaFailed: number;
    inputCohorts: {
      truncated: { total: number; ok: number; disagreements: number };
      full: { total: number; ok: number; disagreements: number };
      unmeasured: number;
    };
    trafficCohorts: {
      organic: number;
      qa: number;
      unknown: number;
    };
    semanticLatency: Latency;
    queueWait: Latency;
    buildExecution: Latency;
    byDeterministicModel: Record<string, number>;
    byRecommendedModel: Record<string, number>;
    byActualModel: Record<string, number>;
    modelPerformance: Array<{
      selectedModel: string;
      total: number;
      initial: number;
      followUp: number;
      qaPassed: number;
      qaFailed: number;
      providerFallbacks: number;
      capacityOverflows: number;
      actualModels: Record<string, number>;
      routingReasons: Record<string, number>;
      queueWait: Latency;
      buildExecution: Latency;
    }>;
  };
  recent: Array<{
    at: number;
    sessionId: string;
    projectId: string;
    trafficClass: 'organic' | 'qa' | 'unknown';
    phase: string | null;
    routingReason: string | null;
    routerMode: string;
    canaryEnrolled: boolean;
    deterministicModel: string | null;
    recommendedModel: string | null;
    selectedModel: string | null;
    actualModel: string | null;
    semanticStatus: string;
    semanticError: string | null;
    semanticLatencyMs: number | null;
    sourceInputBytes: number | null;
    inputBytes: number | null;
    inputTruncated: boolean;
    queueWaitMs: number | null;
    buildExecutionMs: number | null;
    terminalStatus: string | null;
    qaPassed: boolean | null;
    capacityOverflow: string | null;
    policyOverrideReason: string | null;
  }>;
};

function duration(value: number | null): string {
  if (value === null) return '—';
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(1)}s`;
  return `${(value / 60_000).toFixed(1)}m`;
}

function percent(value: number): string {
  return `${(value * 100).toFixed(value >= 0.995 ? 2 : 1)}%`;
}

function statusColor(status: RouterSummary['status']): string {
  if (status === 'healthy') return 'green';
  if (status === 'warning') return 'yellow';
  if (status === 'critical') return 'red';
  return 'gray';
}

function modelRows(metrics: RouterSummary['metrics']) {
  return [...new Set([
    ...Object.keys(metrics.byDeterministicModel),
    ...Object.keys(metrics.byRecommendedModel),
    ...Object.keys(metrics.byActualModel),
  ])].sort().map((model) => ({
    model,
    deterministic: metrics.byDeterministicModel[model] ?? 0,
    recommended: metrics.byRecommendedModel[model] ?? 0,
    actual: metrics.byActualModel[model] ?? 0,
  }));
}

export function AdminRouterHealth() {
  const externalId = useAdminCallerId();
  const [window, setWindow] = useAdminParam('window', '24h', WINDOWS);
  const [trafficClass, setTrafficClass] = useAdminParam(
    'traffic',
    'organic',
    TRAFFIC_CLASSES,
  );
  const [refreshKey, setRefreshKey] = useState(() => routerWindowRefreshKey());

  useEffect(() => {
    const interval = globalThis.setInterval(() => {
      setRefreshKey((current) => {
        const next = routerWindowRefreshKey();
        return next === current ? current : next;
      });
    }, 30_000);
    return () => globalThis.clearInterval(interval);
  }, []);

  const data = useQuery(
    api.admin.router.summary,
    externalId
      ? {
        callerExternalId: externalId,
        windowMs: WINDOW_MS[window],
        refreshKey,
        trafficClass,
      }
      : 'skip',
  ) as RouterSummary | undefined;
  const metrics = data?.metrics;

  return (
    <Stack gap="md">
      <OpsHeader
        title="Model Router"
        description="Shadow recommendations, deterministic selections, capacity reroutes, and launch latency. Semantic routing must remain observational while canary is zero."
        right={
          <Group gap="xs">
            <Badge color={statusColor(data?.status ?? 'waiting')} variant="light">
              {data?.status ?? 'loading'}
            </Badge>
            <SegmentedControl
              size="xs"
              value={trafficClass}
              onChange={(value) => setTrafficClass(value as (typeof TRAFFIC_CLASSES)[number])}
              data={[
                { label: 'Organic', value: 'organic' },
                { label: 'All', value: 'all' },
                { label: 'QA', value: 'qa' },
              ]}
            />
            <SegmentedControl
              size="xs"
              value={window}
              onChange={(value) => setWindow(value as (typeof WINDOWS)[number])}
              data={WINDOWS.map((value) => ({ label: value, value }))}
            />
          </Group>
        }
      />

      <OpsGate signedIn={!!externalId} loading={!!externalId && data === undefined} />

      {data?.status === 'waiting' && (
        <Alert color="blue" title={`Waiting for the first ${trafficClass} receipt`} icon={<IconRoute size={18} />}>
          The router is deployed in shadow mode. This view will populate when a matching Auto build persists its routing receipt.
        </Alert>
      )}
      {data?.alerts.map((item) => (
        <Alert
          key={item.name}
          color={item.severity === 'critical' ? 'red' : 'yellow'}
          title={item.name.replaceAll('-', ' ')}
          icon={<IconAlertTriangle size={18} />}
        >
          {item.message}
        </Alert>
      ))}

      {metrics && (
        <>
          <OpsStatStrip cols={4}>
            <OpsStat label="Receipts" value={metrics.total} sublabel={`${data.sessionCount} sessions · ${data.truncated ? 'partial' : 'complete'} window`} />
            <OpsStat
              label="Availability"
              value={!data.authoritative ? 'partial' : metrics.total ? percent(metrics.availability) : '—'}
              tone={!data.authoritative ? 'warning' : metrics.total && metrics.availability < 0.995 ? 'danger' : 'positive'}
              sublabel={`${metrics.errors} errors · ${metrics.timeouts} timeouts${data.truncated ? ' · rates disabled' : ''}`}
            />
            <OpsStat
              label="Disagreements"
              value={metrics.disagreements}
              tone={metrics.disagreements ? 'info' : 'neutral'}
              sublabel="recommendation vs deterministic"
            />
            <OpsStat
              label="Shadow violations"
              value={metrics.invariantViolations}
              tone={metrics.invariantViolations ? 'danger' : 'positive'}
              sublabel="must remain zero"
            />
          </OpsStatStrip>

          <SimpleGrid cols={{ base: 1, md: 3 }} spacing="sm">
            <LatencyCard title="Semantic router" metrics={metrics.semanticLatency} warningMs={750} criticalMs={1500} authoritative={data.authoritative} />
            <LatencyCard title="Queue wait" metrics={metrics.queueWait} warningMs={60_000} criticalMs={180_000} authoritative={data.authoritative} />
            <LatencyCard title="Build execution" metrics={metrics.buildExecution} warningMs={600_000} criticalMs={900_000} authoritative={data.authoritative} />
          </SimpleGrid>

          <OpsCard title="Traffic cohorts" subtitle="Server-classified launch traffic; legacy receipts remain unknown.">
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
              <InlineMetric label="Organic" value={metrics.trafficCohorts.organic} tone={metrics.trafficCohorts.organic ? 'positive' : 'neutral'} />
              <InlineMetric label="QA" value={metrics.trafficCohorts.qa} tone="info" />
              <InlineMetric label="Legacy unknown" value={metrics.trafficCohorts.unknown} tone={metrics.trafficCohorts.unknown ? 'warning' : 'neutral'} />
            </SimpleGrid>
          </OpsCard>

          <SimpleGrid cols={{ base: 1, lg: 2 }} spacing="sm">
            <OpsCard
              title="Model decisions"
              subtitle="Semantic recommendations are compared with deterministic and actual model use."
            >
              <Table verticalSpacing="xs" horizontalSpacing="sm">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Model</Table.Th>
                    <Table.Th>Deterministic</Table.Th>
                    <Table.Th>Recommended</Table.Th>
                    <Table.Th>Actual</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {modelRows(metrics).map((row) => (
                    <Table.Tr key={row.model}>
                      <Table.Td><Code>{row.model}</Code></Table.Td>
                      <Table.Td>{row.deterministic}</Table.Td>
                      <Table.Td>{row.recommended}</Table.Td>
                      <Table.Td>{row.actual}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </OpsCard>
            <OpsCard title="Policy outcomes" subtitle="Capacity and quality signals that affect launch economics.">
              <SimpleGrid cols={2} spacing="md">
                <InlineMetric label="Capacity overflow" value={metrics.capacityOverflows} tone={metrics.capacityOverflows ? 'warning' : 'positive'} />
                <InlineMetric label="Provider fallback" value={metrics.providerFallbacks} tone={metrics.providerFallbacks ? 'warning' : 'positive'} />
                <InlineMetric label="QA passed" value={metrics.qaPassed} tone="positive" />
                <InlineMetric label="QA failed" value={metrics.qaFailed} tone={metrics.qaFailed ? 'danger' : 'positive'} />
              </SimpleGrid>
            </OpsCard>
          </SimpleGrid>

          <OpsCard
            title="Selected model outcomes"
            subtitle="QA, fallback, and latency stay attributed to the selected route even when another model completes the build."
          >
            <OpsTable
              loading={false}
              empty="No selected-model outcomes in this window."
              head={
                <Table.Tr>
                  <Table.Th>Selected model</Table.Th>
                  <Table.Th>Build mix</Table.Th>
                  <Table.Th>Routing reasons</Table.Th>
                  <Table.Th>Actual models</Table.Th>
                  <Table.Th>QA</Table.Th>
                  <Table.Th>Policy</Table.Th>
                  <Table.Th>Queue p95</Table.Th>
                  <Table.Th>Build p95</Table.Th>
                </Table.Tr>
              }
            >
              {metrics.modelPerformance.map((model) => {
                const measuredQa = model.qaPassed + model.qaFailed;
                return (
                  <Table.Tr key={model.selectedModel}>
                    <Table.Td>
                      <Code>{model.selectedModel}</Code>
                      <Text size="10px" c="dimmed">{model.total} selected</Text>
                    </Table.Td>
                    <Table.Td>{model.initial} initial · {model.followUp} follow-up</Table.Td>
                    <Table.Td><Text size="xs">{formatRoutingReasons(model.routingReasons)}</Text></Table.Td>
                    <Table.Td><Text size="xs">{formatCountMap(model.actualModels)}</Text></Table.Td>
                    <Table.Td>
                      <Text size="xs" c={model.qaFailed ? 'red' : measuredQa ? 'green' : 'dimmed'}>
                        {formatModelQa(model.qaPassed, model.qaFailed, data.authoritative)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {data.authoritative
                        ? `${model.providerFallbacks}/${model.total} fallback · ${model.capacityOverflows} overflow`
                        : `${model.providerFallbacks} fallback · ${model.capacityOverflows} overflow sampled`}
                    </Table.Td>
                    <Table.Td>{formatModelLatency(model.queueWait.p95Ms, data.authoritative)}</Table.Td>
                    <Table.Td>{formatModelLatency(model.buildExecution.p95Ms, data.authoritative)}</Table.Td>
                  </Table.Tr>
                );
              })}
            </OpsTable>
          </OpsCard>

          <OpsCard title="Classifier input" subtitle="Bounded-input behavior without retaining prompt text.">
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
              <InputCohort label="Full input" cohort={metrics.inputCohorts.full} authoritative={data.authoritative} />
              <InputCohort label="Truncated input" cohort={metrics.inputCohorts.truncated} authoritative={data.authoritative} />
              <Stack gap={2}>
                <Text size="xs" c="dimmed">Unmeasured</Text>
                <Text fw={700}>{metrics.inputCohorts.unmeasured}</Text>
                <Text size="xs" c="dimmed">Pre-contract receipts</Text>
              </Stack>
            </SimpleGrid>
          </OpsCard>

          <OpsCard
            title="Recent routing receipts"
            subtitle="No prompts or generated code are exposed in this aggregate view."
          >
            <OpsTable
              loading={false}
              empty="No routing receipts in this window."
              head={
                <Table.Tr>
                  <Table.Th>Age</Table.Th>
                  <Table.Th>Session</Table.Th>
                  <Table.Th>Route</Table.Th>
                  <Table.Th>Semantic</Table.Th>
                  <Table.Th>Queue</Table.Th>
                  <Table.Th>Build</Table.Th>
                  <Table.Th>Result</Table.Th>
                </Table.Tr>
              }
            >
              {data.recent.map((receipt) => (
                <Table.Tr key={`${receipt.sessionId}-${receipt.at}`}>
                  <Table.Td>{fmtAge(receipt.at)}</Table.Td>
                  <Table.Td>
                    <Code>{receipt.sessionId.slice(0, 8)}</Code>
                    <Group gap={4} mt={2} wrap="wrap">
                      <Badge
                        size="xs"
                        color={receipt.trafficClass === 'organic' ? 'green' : receipt.trafficClass === 'qa' ? 'blue' : 'gray'}
                        variant="light"
                      >
                        {receipt.trafficClass}
                      </Badge>
                      <Text size="10px" c="dimmed">{receipt.phase ?? 'unknown'}</Text>
                      {receipt.routingReason && <Text size="10px" c="dimmed">{receipt.routingReason}</Text>}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs"><Code>{receipt.deterministicModel ?? '—'}</Code> → <Code>{receipt.actualModel ?? '—'}</Code></Text>
                    {receipt.capacityOverflow && <Badge size="xs" color="yellow">capacity</Badge>}
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs"><Code>{receipt.recommendedModel ?? receipt.semanticStatus}</Code></Text>
                    <Text size="10px" c={receipt.semanticError ? 'red' : 'dimmed'}>
                      {receipt.semanticError ?? duration(receipt.semanticLatencyMs)}
                    </Text>
                    <Text size="10px" c="dimmed">
                      {receipt.inputBytes === null
                        ? 'input n/a'
                        : `${receipt.inputBytes}B${receipt.inputTruncated ? ` / ${receipt.sourceInputBytes ?? '?'}B` : ''}`}
                    </Text>
                  </Table.Td>
                  <Table.Td>{duration(receipt.queueWaitMs)}</Table.Td>
                  <Table.Td>{duration(receipt.buildExecutionMs)}</Table.Td>
                  <Table.Td>
                    <Badge
                      size="xs"
                      color={receipt.qaPassed === false ? 'red' : receipt.qaPassed === true ? 'green' : 'gray'}
                      variant="light"
                    >
                      {receipt.terminalStatus ?? 'running'}
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </OpsTable>
          </OpsCard>

          <Text size="xs" c="dimmed" ta="right">
            Updated {new Date(data.generatedAt).toLocaleTimeString()} · {trafficClass} · window {window}
          </Text>
        </>
      )}
    </Stack>
  );
}

function InputCohort({
  label,
  cohort,
  authoritative,
}: {
  label: string;
  cohort: InputCohortMetrics;
  authoritative: boolean;
}) {
  return (
    <Stack gap={2}>
      <Text size="xs" c="dimmed">{label}</Text>
      <Text fw={700}>{cohort.total}</Text>
      <Text size="xs" c="dimmed">
        {formatInputCohortDetail(cohort, authoritative)}
      </Text>
    </Stack>
  );
}

function LatencyCard({
  title,
  metrics,
  warningMs,
  criticalMs,
  authoritative,
}: {
  title: string;
  metrics: Latency;
  warningMs: number;
  criticalMs: number;
  authoritative: boolean;
}) {
  const p95 = metrics.p95Ms ?? 0;
  const tone = !authoritative ? 'neutral' : p95 > criticalMs ? 'danger' : p95 > warningMs ? 'warning' : 'positive';
  return (
    <OpsCard title={title} subtitle={`${metrics.samples} measured receipt${metrics.samples === 1 ? '' : 's'}${authoritative ? '' : ' · partial sample'}`}>
      <SimpleGrid cols={3} spacing="md">
        <InlineMetric label="p50" value={duration(metrics.p50Ms)} />
        <InlineMetric label="p95" value={duration(metrics.p95Ms)} tone={tone} />
        <InlineMetric label="max" value={duration(metrics.maxMs)} tone={metrics.maxMs && metrics.maxMs > criticalMs ? 'danger' : 'neutral'} />
      </SimpleGrid>
    </OpsCard>
  );
}

function InlineMetric({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string | number;
  tone?: Tone;
}) {
  return (
    <Stack gap={2} style={{ minWidth: 0 }}>
      <Text size="10px" c="dimmed" fw={700} tt="uppercase">
        {label}
      </Text>
      <Text size="lg" fw={700} style={{ color: TONE_COLOR[tone] }}>
        {value}
      </Text>
    </Stack>
  );
}
