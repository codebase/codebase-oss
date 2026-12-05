'use client';

import Link from 'next/link';
import { useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import { AdminOpsQueue } from './AdminOpsQueue';
import {
  Badge,
  Box,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { IconAlertTriangle, IconBolt, IconShieldLock } from '@tabler/icons-react';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from 'recharts';

function formatDollars(microdollars: number): string {
  return `$${(microdollars / 1_000_000).toFixed(2)}`;
}

function formatPct(pct: number): string {
  return `${(pct * 100).toFixed(1)}%`;
}

function MetricCard({
  label,
  value,
  sublabel,
  tone = 'default',
}: {
  label: string;
  value: string;
  sublabel?: string;
  tone?: 'default' | 'positive' | 'negative' | 'warning';
}) {
  const color =
    tone === 'positive' ? '#22c55e' : tone === 'negative' ? '#ef4444' : tone === 'warning' ? '#f59e0b' : 'rgba(255,255,255,0.9)';
  return (
    <Card
      padding="md"
      style={{
        backgroundColor: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <Text size="xs" c="dimmed" fw={600} style={{ letterSpacing: '0.06em', textTransform: 'uppercase' }}>
        {label}
      </Text>
      <Text size="28px" fw={700} mt={4} style={{ color }}>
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

type Alerts = {
  openAbuseFlags: number;
  topAbuseFlags: Array<{
    _id: string;
    userId: string;
    source: string;
    severity: string;
    summary: string;
    createdAt: number;
  }>;
  openBreakers: Array<{ modelId: string; reason: string }>;
};

type DailyMarginRow = {
  dayStart: number;
  builds: number;
  marginMicrodollars: number;
  retailMicrodollars: number;
  marginPct: number;
};

function severityColor(severity: string): string {
  if (severity === 'critical') return 'red';
  if (severity === 'warn') return 'orange';
  return 'gray';
}

export function AdminHome() {
  const externalId = useAdminCallerId();
  const metrics = useQuery(
    api.admin.metrics.overview,
    externalId ? { callerExternalId: externalId } : 'skip',
  );
  const alerts = useQuery(
    api.admin.metrics.alerts,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as Alerts | undefined;
  const dailyMargin = useQuery(
    api.admin.metrics.dailyMargin,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as DailyMarginRow[] | undefined;
  if (!externalId) {
    return (
      <Stack>
        <Title order={2}>Admin</Title>
        <Text c="dimmed">Sign in to load operator metrics.</Text>
      </Stack>
    );
  }

  if (metrics === undefined) {
    return (
      <Stack>
        <Title order={2}>Admin</Title>
        <Text c="dimmed">Loading…</Text>
      </Stack>
    );
  }

  // metrics can be null or error — handle by showing empty state
  if (!metrics) {
    return (
      <Stack>
        <Title order={2}>Admin</Title>
        <Text c="dimmed">Unable to load metrics. Check role assignment.</Text>
      </Stack>
    );
  }

  const m = metrics as NonNullable<typeof metrics>;
  const marginTone: 'positive' | 'negative' | 'warning' =
    m.last30d.marginPct >= 0.4 ? 'positive' : m.last30d.marginPct >= 0.2 ? 'warning' : 'negative';

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>Admin Home</Title>
        <Text size="sm" c="dimmed">
          Operator overview — last 30 days.
        </Text>
      </div>

      {m.modelsMissingRetail > 0 && (
        <Card
          padding="sm"
          style={{
            backgroundColor: 'rgba(245,158,11,0.08)',
            border: '1px solid rgba(245,158,11,0.3)',
          }}
        >
          <Group gap={8}>
            <Badge color="orange" variant="light">
              Action needed
            </Badge>
            <Text size="sm">
              <strong>{m.modelsMissingRetail}</strong> model(s) have wholesale cost but no retail
              pricing — currently billing at pass-through (0% margin). Visit{' '}
              <a href="/admin/pricing" style={{ color: '#60a5fa' }}>
                Finance → Pricing
              </a>
              .
            </Text>
          </Group>
        </Card>
      )}

      {/* Operator queues first — business metrics matter, but a breached DSAR
          or a stuck payment webhook is what needs a human this minute. */}
      <AdminOpsQueue />

      <AlertsCard alerts={alerts} />
      <MarginTrendCard series={dailyMargin} currentPct={m.last30d.marginPct} />

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="md">
        <MetricCard label="Users (total)" value={m.usersTotal.toLocaleString()} sublabel={`${m.usersActive30d} active in 30d`} />
        <MetricCard label="Paid users" value={m.usersPaid.toLocaleString()} sublabel={`of ${m.usersTotal} total`} />
        <MetricCard
          label="Builds (30d)"
          value={m.last30d.buildsCount.toLocaleString()}
          sublabel="completed inferences"
        />
        <MetricCard
          label="Margin (30d)"
          value={formatPct(m.last30d.marginPct)}
          sublabel="retail − wholesale"
          tone={marginTone}
        />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 2, md: 3 }} spacing="md">
        <MetricCard label="Retail revenue (30d)" value={formatDollars(m.last30d.retailMicrodollars)} />
        <MetricCard
          label="Wholesale COGS (30d)"
          value={formatDollars(m.last30d.wholesaleMicrodollars)}
        />
        <MetricCard
          label="Gross margin $ (30d)"
          value={formatDollars(m.last30d.marginMicrodollars)}
          tone={marginTone}
        />
      </SimpleGrid>

      <Card
        padding="md"
        style={{
          backgroundColor: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <Title order={5} mb="sm">
          Plan distribution
        </Title>
        <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
          {(['free', 'starter', 'builder', 'pro'] as const).map((plan) => (
            <Group key={plan} justify="space-between">
              <Text size="sm" tt="capitalize" c="dimmed">
                {plan}
              </Text>
              <Text size="sm" fw={600}>
                {(m.planCounts?.[plan] ?? 0).toLocaleString()}
              </Text>
            </Group>
          ))}
        </SimpleGrid>
      </Card>

      <Card
        padding="md"
        style={{
          backgroundColor: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <Title order={5} mb="sm">
          Model coverage
        </Title>
        <Group gap="lg">
          <Group gap={6}>
            <Text size="sm" c="dimmed">
              Total models:
            </Text>
            <Text size="sm" fw={600}>
              {m.modelsTotal}
            </Text>
          </Group>
          <Group gap={6}>
            <Text size="sm" c="dimmed">
              With retail:
            </Text>
            <Text size="sm" fw={600}>
              {m.modelsWithRetail}
            </Text>
          </Group>
          <Group gap={6}>
            <Text size="sm" c="dimmed">
              Missing retail:
            </Text>
            <Text size="sm" fw={600} c={m.modelsMissingRetail > 0 ? 'orange' : 'green'}>
              {m.modelsMissingRetail}
            </Text>
          </Group>
        </Group>
      </Card>
    </Stack>
  );
}

function AlertsCard({ alerts }: { alerts: Alerts | undefined }) {
  if (alerts === undefined) return null;
  const nothingUrgent = alerts.openAbuseFlags === 0 && alerts.openBreakers.length === 0;

  if (nothingUrgent) {
    return (
      <Card
        padding="md"
        style={{
          backgroundColor: 'rgba(34,197,94,0.05)',
          border: '1px solid rgba(34,197,94,0.2)',
        }}
      >
        <Group gap={8}>
          <IconShieldLock size={14} color="#22c55e" />
          <Text size="sm" c="dimmed">
            No open alerts. Abuse queue and circuit breakers are both clear.
          </Text>
        </Group>
      </Card>
    );
  }

  return (
    <Card
      padding="md"
      style={{
        backgroundColor: 'rgba(239,68,68,0.05)',
        border: '1px solid rgba(239,68,68,0.3)',
      }}
    >
      <Stack gap="sm">
        <Group justify="space-between">
          <Group gap={8}>
            <IconBolt size={14} color="#ef4444" />
            <Title order={5} m={0}>
              Alerts
            </Title>
          </Group>
          <Group gap={6}>
            <Link
              href="/admin/abuse"
              style={{ fontSize: 12, color: '#60a5fa', textDecoration: 'none' }}
            >
              open queue →
            </Link>
          </Group>
        </Group>

        <Group gap="lg" wrap="wrap">
          {alerts.openAbuseFlags > 0 && (
            <Group gap={6}>
              <Badge color="red" variant="light">
                {alerts.openAbuseFlags}
              </Badge>
              <Text size="sm">open abuse flag{alerts.openAbuseFlags === 1 ? '' : 's'}</Text>
            </Group>
          )}
          {alerts.openBreakers.length > 0 && (
            <Group gap={6}>
              <Badge color="orange" variant="light">
                {alerts.openBreakers.length}
              </Badge>
              <Text size="sm">circuit breaker{alerts.openBreakers.length === 1 ? '' : 's'} open</Text>
            </Group>
          )}
        </Group>

        {alerts.topAbuseFlags.length > 0 && (
          <Stack gap={4}>
            {alerts.topAbuseFlags.map((f) => (
              <Group key={f._id} gap={8} wrap="nowrap">
                <Badge size="xs" variant="light" color={severityColor(f.severity)}>
                  {f.severity}
                </Badge>
                <Text size="xs" c="dimmed" ff="monospace" style={{ flexShrink: 0 }}>
                  {f.source}
                </Text>
                <Text size="xs" style={{ flex: 1 }} lineClamp={1}>
                  {f.summary}
                </Text>
              </Group>
            ))}
          </Stack>
        )}

        {alerts.openBreakers.length > 0 && (
          <Group gap={6} wrap="wrap">
            {alerts.openBreakers.slice(0, 4).map((b) => (
              <Badge key={b.modelId} variant="light" color="orange" leftSection={<IconAlertTriangle size={10} />}>
                {b.modelId}: {b.reason}
              </Badge>
            ))}
          </Group>
        )}
      </Stack>
    </Card>
  );
}

function MarginTrendCard({
  series,
  currentPct,
}: {
  series: DailyMarginRow[] | undefined;
  currentPct: number;
}) {
  if (series === undefined) return null;

  const data = series.map((d) => ({
    day: new Date(d.dayStart).toISOString().slice(5, 10),
    marginPct: d.marginPct,
    marginMicrodollars: d.marginMicrodollars,
    builds: d.builds,
  }));

  const hasData = data.some((d) => d.builds > 0);
  if (!hasData) {
    return (
      <Card
        padding="md"
        style={{
          backgroundColor: 'rgba(255,255,255,0.03)',
          border: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <Title order={5} mb={2}>
          Margin trend (30d)
        </Title>
        <Text size="xs" c="dimmed">
          No usage in the window yet — the sparkline lights up after the first build.
        </Text>
      </Card>
    );
  }

  // Compare the trailing-7-day mean to the leading-7-day mean so the card
  // surfaces directional drift rather than the raw pct (which is already
  // in the KPI grid).
  const mean = (vals: number[]) =>
    vals.reduce((s, v) => s + v, 0) / Math.max(vals.length, 1);
  const leading7 = mean(
    data.slice(0, 7).filter((_, i) => series[i]!.builds > 0).map((d) => d.marginPct),
  );
  const trailing7 = mean(
    data.slice(-7).filter((_, i) => series[series.length - 7 + i]!.builds > 0).map((d) => d.marginPct),
  );
  const delta = trailing7 - leading7;

  return (
    <Card
      padding="md"
      style={{
        backgroundColor: 'rgba(255,255,255,0.03)',
        border: '1px solid rgba(255,255,255,0.06)',
      }}
    >
      <Group justify="space-between" mb="sm" wrap="nowrap">
        <div>
          <Title order={5} m={0}>
            Margin trend (30d)
          </Title>
          <Text size="xs" c="dimmed" mt={2}>
            daily margin% from usageLog + retail pricing
          </Text>
        </div>
        <Group gap={6}>
          <Badge variant="light" color={currentPct >= 0.4 ? 'teal' : currentPct >= 0.2 ? 'orange' : 'red'}>
            now {(currentPct * 100).toFixed(1)}%
          </Badge>
          <Badge
            variant="light"
            color={delta >= 0 ? 'teal' : delta <= -0.05 ? 'red' : 'orange'}
          >
            {delta >= 0 ? '▲' : '▼'} {(Math.abs(delta) * 100).toFixed(1)}pp vs 7d prior
          </Badge>
        </Group>
      </Group>
      <Box style={{ height: 100 }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ left: 0, right: 0, top: 4, bottom: 0 }}>
            <defs>
              <linearGradient id="marginFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#22c55e" stopOpacity={0.35} />
                <stop offset="100%" stopColor="#22c55e" stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis dataKey="day" hide />
            <YAxis hide domain={[0, 'auto']} />
            <RTooltip
              contentStyle={{
                background: '#0a0a0f',
                border: '1px solid rgba(255,255,255,0.1)',
                fontSize: 11,
              }}
              formatter={(value: unknown, name: unknown) => {
                const n = Number(value);
                if (String(name) === 'marginPct') return [`${(n * 100).toFixed(1)}%`, 'margin'];
                return [String(value), String(name)];
              }}
              labelFormatter={(l) => `day ${l}`}
            />
            <Area
              type="monotone"
              dataKey="marginPct"
              stroke="#22c55e"
              strokeWidth={2}
              fill="url(#marginFill)"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </Box>
    </Card>
  );
}
