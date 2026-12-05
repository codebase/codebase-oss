'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Badge,
  Box,
  Button,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AdminPeriod,
  AdminPeriodToggle,
  formatCents,
  formatDollars,
  formatPct,
} from './AdminPeriodToggle';

type WaterfallResponse = {
  period: AdminPeriod;
  windowStart: number;
  generatedAt: number;
  newCents: number;
  expansionCents: number;
  contractionCents: number;
  churnCents: number;
  netCents: number;
};

type ErrorClustersResponse = {
  generatedAt: number;
  sinceMs: number;
  totalFailures: number;
  clusters: Array<{
    reason: string;
    count: number;
    affectedUsers: number;
    example: {
      projectId: string;
      name: string;
      userId: string;
      hint: string;
      buildLogTail: string | null;
      updatedAt: number;
    } | null;
  }>;
};

type TopCustomersResponse = {
  generatedAt: number;
  rows: Array<{
    externalId: string;
    email: string | null;
    planId: string;
    mrrCents: number;
    billingStatus: string;
    lastUsageAt: number | null;
    recentFailures24h: number;
  }>;
};

type SnapshotHistoryResponse = {
  generatedAt: number;
  rows: Array<{
    date: string;
    mrrCents: number;
    arrCents: number;
    usersTotal: number;
    usersPaid: number;
    usersActive30d: number;
    buildsLast24h: number;
    marginPctLast30d: number;
  }>;
};

type LtvResponse = {
  generatedAt: number;
  activePaid: number;
  mrrCents: number;
  arrCents: number;
  arpuMonthlyMicrodollars: number;
  grossMargin: number;
  monthlyChurn: number;
  ltvMicrodollars: number;
  newPaid90d: number;
  marketingSpend90dMicrodollars: number;
  cacMicrodollars: number;
  paybackMonths: number | null;
};

function MetricCard({
  label,
  value,
  sublabel,
  tone,
}: {
  label: string;
  value: string;
  sublabel?: string;
  tone?: 'positive' | 'warning' | 'negative';
}) {
  const color =
    tone === 'positive'
      ? '#22c55e'
      : tone === 'warning'
        ? '#f59e0b'
        : tone === 'negative'
          ? '#ef4444'
          : 'rgba(255,255,255,0.9)';
  return (
    <Card
      padding="md"
      style={{
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <Text
        size="10px"
        fw={700}
        c="dimmed"
        style={{ letterSpacing: '0.06em', textTransform: 'uppercase' }}
      >
        {label}
      </Text>
      <Text size="26px" fw={700} mt={4} style={{ color }}>
        {value}
      </Text>
      {sublabel && (
        <Text size="xs" c="dimmed" mt={2}>
          {sublabel}
        </Text>
      )}
    </Card>
  );
}

export function AdminLifecycle() {
  const externalId = useAdminCallerId();
  const [waterfallPeriod, setWaterfallPeriod] = useState<AdminPeriod>('month');
  const data = useQuery(
    api.admin.lifecycle.ltv,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as LtvResponse | undefined;
  const waterfall = useQuery(
    api.admin.lifecycle.mrrWaterfall,
    externalId ? { callerExternalId: externalId, period: waterfallPeriod } : 'skip',
  ) as WaterfallResponse | undefined;
  const errors = useQuery(
    api.admin.lifecycle.errorClusters,
    externalId ? { callerExternalId: externalId, limit: 8 } : 'skip',
  ) as ErrorClustersResponse | undefined;
  const topCustomers = useQuery(
    api.admin.lifecycle.topCustomers,
    externalId ? { callerExternalId: externalId, limit: 10 } : 'skip',
  ) as TopCustomersResponse | undefined;
  const history = useQuery(
    api.admin.lifecycle.snapshotHistory,
    externalId ? { callerExternalId: externalId, days: 90 } : 'skip',
  ) as SnapshotHistoryResponse | undefined;

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Customer lifecycle economics</Title>
        <Text size="sm" c="dimmed">
          ARPU, LTV, CAC, and payback. Gross margin and CAC inputs are derived
          from the last 90 days.
        </Text>
      </div>

      {!externalId && <Text c="dimmed">Sign in to load lifecycle metrics.</Text>}
      {externalId && data === undefined && <Text c="dimmed">Loading…</Text>}

      {data && (
        <>
          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="md">
            <MetricCard
              label="MRR"
              value={formatCents(data.mrrCents)}
              sublabel={`${data.activePaid} paying`}
              tone="positive"
            />
            <MetricCard
              label="ARR"
              value={formatCents(data.arrCents)}
              sublabel="MRR × 12"
              tone="positive"
            />
            <MetricCard
              label="ARPU (monthly)"
              value={formatDollars(data.arpuMonthlyMicrodollars)}
              sublabel="MRR / paying"
            />
            <MetricCard
              label="Gross margin (90d)"
              value={formatPct(data.grossMargin)}
              sublabel="retail − COGS / retail"
              tone={
                data.grossMargin >= 0.4
                  ? 'positive'
                  : data.grossMargin >= 0.2
                    ? 'warning'
                    : 'negative'
              }
            />
          </SimpleGrid>

          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="md">
            <MetricCard
              label="Monthly churn"
              value={formatPct(data.monthlyChurn)}
              sublabel="paused last 30d / active+paused"
              tone={
                data.monthlyChurn === 0
                  ? 'positive'
                  : data.monthlyChurn <= 0.03
                    ? 'warning'
                    : 'negative'
              }
            />
            <MetricCard
              label="LTV"
              value={formatDollars(data.ltvMicrodollars)}
              sublabel={
                data.monthlyChurn > 0
                  ? 'ARPU × margin / monthly churn'
                  : 'fallback: ARPU × 36 (no churn yet)'
              }
              tone="positive"
            />
            <MetricCard
              label="CAC (90d)"
              value={
                data.cacMicrodollars > 0
                  ? formatDollars(data.cacMicrodollars)
                  : 'no marketing data'
              }
              sublabel={`${data.newPaid90d} new paid · ${formatDollars(data.marketingSpend90dMicrodollars)} spent`}
            />
            <MetricCard
              label="Payback"
              value={
                data.paybackMonths === null
                  ? '—'
                  : data.paybackMonths === 0
                    ? 'instant'
                    : `${data.paybackMonths.toFixed(1)} mo`
              }
              sublabel="CAC / (ARPU × margin)"
              tone={
                data.paybackMonths === null || data.paybackMonths === 0
                  ? 'positive'
                  : data.paybackMonths <= 12
                    ? 'positive'
                    : data.paybackMonths <= 18
                      ? 'warning'
                      : 'negative'
              }
            />
          </SimpleGrid>

          <Card
            padding="md"
            style={{
              background: 'rgba(255,255,255,0.03)',
              border: '1px solid rgba(255,255,255,0.06)',
            }}
          >
            <Title order={5} mb={4}>
              Health of the lifecycle math
            </Title>
            <Stack gap={4}>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  LTV : CAC ratio
                </Text>
                <Text size="xs" fw={600} ff="monospace">
                  {data.cacMicrodollars > 0
                    ? `${(data.ltvMicrodollars / data.cacMicrodollars).toFixed(1)}×`
                    : 'N/A — no marketing spend recorded'}
                </Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  ARPU annualised
                </Text>
                <Text size="xs" fw={600} ff="monospace">
                  {formatDollars(data.arpuMonthlyMicrodollars * 12)}
                </Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Gross profit per customer per month
                </Text>
                <Text size="xs" fw={600} ff="monospace">
                  {formatDollars(data.arpuMonthlyMicrodollars * data.grossMargin)}
                </Text>
              </Group>
            </Stack>
          </Card>
        </>
      )}

      <HistoryCard data={history} signedIn={!!externalId} />

      <MrrWaterfallCard
        period={waterfallPeriod}
        onPeriodChange={setWaterfallPeriod}
        data={waterfall}
        signedIn={!!externalId}
      />

      <TopCustomersCard data={topCustomers} signedIn={!!externalId} />

      <ErrorClustersCard data={errors} signedIn={!!externalId} />
    </Stack>
  );
}

function HistoryCard({
  data,
  signedIn,
}: {
  data: SnapshotHistoryResponse | undefined;
  signedIn: boolean;
}) {
  const chart = (data?.rows ?? []).map((r) => ({
    date: r.date.slice(5), // MM-DD
    MRR: r.mrrCents / 100,
    'Paid users': r.usersPaid,
  }));
  const first = data?.rows[0];
  const last = data?.rows[data.rows.length - 1];
  const mrrDelta = last && first ? last.mrrCents - first.mrrCents : 0;
  const usersDelta = last && first ? last.usersPaid - first.usersPaid : 0;

  return (
    <Card
      padding="md"
      style={{
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <Group justify="space-between" mb="sm" wrap="wrap">
        <div>
          <Title order={5} m={0}>
            Historical trend (last 90 days)
          </Title>
          <Text size="xs" c="dimmed" mt={2}>
            Real captured snapshots — daily cron writes one row per UTC day.
            Curve only fills in once snapshots accumulate; back-fill not done
            for historical periods before the cron started.
          </Text>
        </div>
        {data && data.rows.length > 1 && (
          <Group gap="xs">
            <Badge variant="light" color={mrrDelta >= 0 ? 'teal' : 'red'}>
              MRR {mrrDelta >= 0 ? '+' : ''}
              {formatCents(mrrDelta)}
            </Badge>
            <Badge variant="light" color={usersDelta >= 0 ? 'teal' : 'red'}>
              Paid {usersDelta >= 0 ? '+' : ''}
              {usersDelta}
            </Badge>
          </Group>
        )}
      </Group>
      {!signedIn && <Text c="dimmed" size="sm">Sign in to load.</Text>}
      {signedIn && data === undefined && <Text c="dimmed" size="sm">Loading…</Text>}
      {data && data.rows.length === 0 && (
        <Text c="dimmed" size="sm">
          No snapshots yet — the daily cron writes the first row at 00:05 UTC.
          You can trigger it manually with{' '}
          <code>npx convex run admin:lifecycle:captureSnapshot</code>.
        </Text>
      )}
      {data && data.rows.length > 0 && (
        <Box style={{ height: 220 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart}>
              <CartesianGrid stroke="rgba(255,255,255,0.05)" />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#888' }} />
              <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#888' }} />
              <YAxis
                yAxisId="right"
                orientation="right"
                tick={{ fontSize: 10, fill: '#888' }}
              />
              <Tooltip
                contentStyle={{
                  background: '#0a0a0f',
                  border: '1px solid rgba(255,255,255,0.1)',
                  fontSize: 11,
                }}
                formatter={(v: unknown, name: unknown) => {
                  if (name === 'MRR') return [`$${Number(v).toFixed(2)}`, 'MRR'];
                  return [String(v), 'Paid users'];
                }}
              />
              <Bar yAxisId="left" dataKey="MRR" fill="#22c55e" />
              <Bar yAxisId="right" dataKey="Paid users" fill="#60a5fa" />
            </BarChart>
          </ResponsiveContainer>
        </Box>
      )}
    </Card>
  );
}

function TopCustomersCard({
  data,
  signedIn,
}: {
  data: TopCustomersResponse | undefined;
  signedIn: boolean;
}) {
  return (
    <Card
      padding="md"
      style={{
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <div>
        <Title order={5} m={0}>
          Top customers by MRR contribution
        </Title>
        <Text size="xs" c="dimmed" mt={2}>
          Largest paying accounts — at-risk badges flag inactive or
          past-due rows so account management can act fast.
        </Text>
      </div>
      {!signedIn && <Text c="dimmed" size="sm" mt="sm">Sign in to load.</Text>}
      {signedIn && data === undefined && <Text c="dimmed" size="sm" mt="sm">Loading…</Text>}
      {data && data.rows.length === 0 && (
        <Text c="dimmed" size="sm" mt="sm">No paying customers yet.</Text>
      )}
      {data && data.rows.length > 0 && (
        <Stack gap="xs" mt="sm">
          {data.rows.map((row, i) => {
            const inactive =
              row.billingStatus !== 'active' && row.billingStatus !== undefined;
            const stale = !row.lastUsageAt || Date.now() - row.lastUsageAt > 14 * 86_400_000;
            const hot = row.recentFailures24h >= 3;
            const badgeColor = inactive ? 'red' : hot ? 'orange' : stale ? 'yellow' : 'teal';
            const badgeLabel = inactive
              ? row.billingStatus
              : hot
                ? `${row.recentFailures24h} failures 24h`
                : stale
                  ? 'inactive 14d'
                  : 'healthy';
            return (
              <Group key={row.externalId} justify="space-between" gap="xs" wrap="nowrap">
                <Group gap="sm" style={{ flex: 1, minWidth: 0 }} wrap="nowrap">
                  <Text size="xs" c="dimmed" ff="monospace" w={20}>
                    {i + 1}
                  </Text>
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Text size="sm" fw={600} truncate>
                      {row.email ?? row.externalId}
                    </Text>
                    <Text size="10px" c="dimmed" ff="monospace">
                      {row.planId} · {formatCents(row.mrrCents)}/mo
                    </Text>
                  </Stack>
                  <Badge size="xs" variant="light" color={badgeColor}>
                    {badgeLabel}
                  </Badge>
                </Group>
                <Button
                  component={Link}
                  href={`/admin/users?u=${encodeURIComponent(row.externalId)}`}
                  size="xs"
                  variant="subtle"
                >
                  Open
                </Button>
              </Group>
            );
          })}
        </Stack>
      )}
    </Card>
  );
}

function MrrWaterfallCard({
  period,
  onPeriodChange,
  data,
  signedIn,
}: {
  period: AdminPeriod;
  onPeriodChange: (p: AdminPeriod) => void;
  data: WaterfallResponse | undefined;
  signedIn: boolean;
}) {
  const chartData = data
    ? [
        { key: 'Start', value: 0 },
        { key: 'New', value: data.newCents / 100 },
        { key: 'Expansion', value: data.expansionCents / 100 },
        { key: 'Contraction', value: -data.contractionCents / 100 },
        { key: 'Churn', value: -data.churnCents / 100 },
        { key: 'Net', value: data.netCents / 100 },
      ]
    : [];

  return (
    <Card
      padding="md"
      style={{
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <Group justify="space-between" mb="sm">
        <div>
          <Title order={5} m={0}>
            MRR waterfall
          </Title>
          <Text size="xs" c="dimmed" mt={2}>
            New + expansion − contraction − churn = net MRR change in window
          </Text>
        </div>
        <AdminPeriodToggle value={period} onChange={onPeriodChange} disabled={!signedIn} />
      </Group>
      {!signedIn && <Text c="dimmed" size="sm">Sign in to load waterfall.</Text>}
      {signedIn && data === undefined && <Text c="dimmed" size="sm">Loading…</Text>}
      {data && (
        <>
          <SimpleGrid cols={{ base: 2, md: 5 }} spacing="sm" mb="sm">
            <WaterfallStat label="New" value={formatCents(data.newCents)} tone="positive" />
            <WaterfallStat
              label="Expansion"
              value={formatCents(data.expansionCents)}
              tone="positive"
            />
            <WaterfallStat
              label="Contraction"
              value={`-${formatCents(data.contractionCents)}`}
              tone="negative"
            />
            <WaterfallStat
              label="Churn"
              value={`-${formatCents(data.churnCents)}`}
              tone="negative"
            />
            <WaterfallStat
              label="Net"
              value={`${data.netCents >= 0 ? '+' : ''}${formatCents(data.netCents)}`}
              tone={data.netCents >= 0 ? 'positive' : 'negative'}
            />
          </SimpleGrid>
          <Box style={{ height: 200 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="key" tick={{ fontSize: 10, fill: '#888' }} />
                <YAxis tick={{ fontSize: 10, fill: '#888' }} />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                <Tooltip
                  contentStyle={{
                    background: '#0a0a0f',
                    border: '1px solid rgba(255,255,255,0.1)',
                    fontSize: 11,
                  }}
                  formatter={(v: unknown) => [`$${Number(v).toFixed(2)}`, '']}
                />
                <Bar dataKey="value" fill="#60a5fa" />
              </BarChart>
            </ResponsiveContainer>
          </Box>
          <Text size="xs" c="dimmed" mt="xs">
            Expansion/contraction read from `user.plan.change` audit rows in
            window; churn from `userCredits.billingStatus = paused` updates.
          </Text>
        </>
      )}
    </Card>
  );
}

function WaterfallStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: 'positive' | 'negative';
}) {
  const color = tone === 'positive' ? '#22c55e' : '#ef4444';
  return (
    <Box>
      <Text
        size="10px"
        fw={700}
        c="dimmed"
        style={{ letterSpacing: '0.06em', textTransform: 'uppercase' }}
      >
        {label}
      </Text>
      <Text size="18px" fw={700} mt={2} style={{ color }}>
        {value}
      </Text>
    </Box>
  );
}

function ErrorClustersCard({
  data,
  signedIn,
}: {
  data: ErrorClustersResponse | undefined;
  signedIn: boolean;
}) {
  return (
    <Card
      padding="md"
      style={{
        background: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <div>
        <Title order={5} m={0}>
          Repair queue — top error clusters (7d)
        </Title>
        <Text size="xs" c="dimmed" mt={2}>
          Project failures grouped by root-cause reason so the team can triage
          which template/build path to fix first. Each row carries one example
          to drop into a debugging session.
        </Text>
      </div>
      {!signedIn && <Text c="dimmed" size="sm" mt="sm">Sign in to load.</Text>}
      {signedIn && data === undefined && <Text c="dimmed" size="sm" mt="sm">Loading…</Text>}
      {data && data.clusters.length === 0 && (
        <Text c="dimmed" size="sm" mt="sm">No project failures in the window.</Text>
      )}
      {data && data.clusters.length > 0 && (
        <Stack gap="xs" mt="sm">
          {data.clusters.map((c) => (
            <Box
              key={c.reason}
              p="sm"
              style={{
                background: 'rgba(239,68,68,0.05)',
                border: '1px solid rgba(239,68,68,0.18)',
                borderRadius: 6,
              }}
            >
              <Group justify="space-between" wrap="wrap">
                <Group gap={6}>
                  <Badge size="sm" variant="light" color="red">
                    {c.reason}
                  </Badge>
                  <Text size="xs" c="dimmed">
                    {c.count} failure{c.count === 1 ? '' : 's'} · {c.affectedUsers} user
                    {c.affectedUsers === 1 ? '' : 's'}
                  </Text>
                </Group>
              </Group>
              {c.example && (
                <Stack gap={2} mt={4}>
                  <Group justify="space-between" gap="xs" wrap="nowrap">
                    <Text size="xs" style={{ flex: 1, minWidth: 0 }}>
                      <strong>{c.example.name}</strong> — {c.example.hint}
                    </Text>
                    <Button
                      component={Link}
                      href={`/admin/users?u=${encodeURIComponent(c.example.userId)}`}
                      size="xs"
                      variant="subtle"
                    >
                      Open user
                    </Button>
                  </Group>
                  {c.example.buildLogTail && (
                    <Text
                      size="10px"
                      ff="monospace"
                      c="dimmed"
                      style={{
                        whiteSpace: 'pre-wrap',
                        maxHeight: 80,
                        overflow: 'auto',
                      }}
                    >
                      {c.example.buildLogTail}
                    </Text>
                  )}
                </Stack>
              )}
            </Box>
          ))}
        </Stack>
      )}
    </Card>
  );
}
