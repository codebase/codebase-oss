'use client';

/**
 * BillingDashboard — token consumption charts and per-model breakdown
 * for the settings billing tab. Uses recharts for visualization and
 * the Convex dailyUsage query for data.
 */

import { useEffect, useMemo, useState } from 'react';
import { Box, Text, Group, Stack, Badge, Table, useMantineColorScheme, Skeleton, SegmentedControl } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { useConvexAuth, useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '@/convex/_generated/api';
import {
  AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer,
  CartesianGrid,
} from 'recharts';

interface BillingDashboardProps {
  userId: string;
  /** When true, show platform-wide usage (all users) instead of per-user */
  showAllUsers?: boolean;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatCost(microdollars: number): string {
  const dollars = microdollars / 1_000_000;
  if (dollars < 0.01) return '<$0.01';
  return `$${dollars.toFixed(2)}`;
}

export function BillingDashboard({ userId, showAllUsers }: BillingDashboardProps) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('settings.billing.usageDashboard');
  const locale = useLocale();
  const isDark = colorScheme === 'dark';
  const isMobile = useMediaQuery('(max-width: 48em)');
  const { isAuthenticated } = useConvexAuth();
  const needsUserData = !showAllUsers && !!userId;
  const canQuery = needsUserData && isAuthenticated;
  // Dev/QA bypass sessions should render the shell without fan-out reads. The
  // public usageLog queries are self-service only and now require caller-bound
  // identity, so only real user-scoped settings views should query them.
  const queryArgs = canQuery ? { userId, windowDays: 30 } : 'skip' as const;
  const statsArgs = canQuery ? { userId } : 'skip' as const;
  const usage = useQuery(api.usageLog.dailyUsage, queryArgs);
  const stats = useQuery(api.usageLog.getUserStats, statsArgs);
  const invoices = useQuery(api.usageLog.monthlyInvoices, statsArgs);

  // If queries haven't resolved after 3s (e.g. Convex functions not deployed),
  // fall through with empty data instead of showing infinite skeletons.
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    setTimedOut(false);
    if (needsUserData && !isAuthenticated) return;
    if (usage && stats) return;
    const t = setTimeout(() => setTimedOut(true), 3000);
    return () => clearTimeout(t);
  }, [usage, stats, needsUserData, isAuthenticated, userId]);

  const safeUsage = usage ?? { daily: [], models: [], totalBuilds: 0 };
  const safeStats = stats ?? { totalTokens: 0, totalCostMicrodollars: 0, totalCredits: 0, buildCount: 0 };

  const chartColors = {
    tokens: isDark ? '#60a5fa' : '#3b82f6',
    cost: isDark ? '#34d399' : '#10b981',
    grid: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
    text: isDark ? '#888' : '#999',
    bg: isDark ? 'rgba(12,12,20,0.8)' : 'rgba(255,255,255,0.9)',
    border: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
  };

  // Fill empty days in the 30-day window so the chart has no gaps
  const chartData = useMemo(() => {
    const daily = safeUsage.daily;
    if (!daily) return [];
    const map = new Map(daily.map((d) => [d.date, d]));
    const result = [];
    const now = new Date();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().split('T')[0]!;
      const entry = map.get(key!);
      result.push({
        date: key,
        label: `${d.getMonth() + 1}/${d.getDate()}`,
        tokens: entry?.tokens ?? 0,
        cost: entry?.cost ?? 0,
        builds: entry?.builds ?? 0,
      });
    }
    return result;
  }, [safeUsage.daily]);

  // Invoice status filter
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'current' | 'closed'>('all');
  const safeInvoices = useMemo(() => invoices ?? [], [invoices]);

  const filteredInvoices = useMemo(() => {
    if (invoiceFilter === 'all') return safeInvoices;
    if (invoiceFilter === 'current') return safeInvoices.filter((i) => i.isCurrent);
    return safeInvoices.filter((i) => !i.isCurrent);
  }, [safeInvoices, invoiceFilter]);

  const downloadStatement = (inv: typeof safeInvoices[number]) => {
    const [y, m] = inv.period.split('-');
    const label = new Date(Number(y), Number(m) - 1).toLocaleDateString(locale, { year: 'numeric', month: 'long' });
    const status = inv.isCurrent ? t('invoiceStatuses.currentInProgress') : t('invoiceStatuses.closed');
    const lines = [
      t('statement.title'),
      t('statement.period', { period: label }),
      '='.repeat(50),
      '',
      t('statement.builds', { count: inv.builds }),
      t('statement.successful', { count: inv.successCount }),
      t('statement.failed', { count: inv.failedCount }),
      t('statement.tokens', { tokens: formatTokens(inv.tokens) }),
      t('statement.modelsUsed', { count: inv.modelCount }),
      '',
      t('statement.costSummary'),
      '-'.repeat(50),
      t('statement.grossCost', { cost: formatCost(inv.cost) }),
      t('statement.creditsApplied', { cost: formatCost(inv.cost) }),
      t('statement.researchDiscount'),
      t('statement.amountDue'),
      '',
      t('statement.status', { status }),
      '',
      '='.repeat(50),
      t('statement.generated', { date: new Date().toISOString() }),
      t('statement.researchNote'),
      t('statement.portalNote'),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `codebase-statement-${inv.period}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cardStyle = {
    padding: '16px 20px',
    borderRadius: 10,
    border: `1px solid ${chartColors.border}`,
    backgroundColor: chartColors.bg,
  };

  const [activeTab, setActiveTab] = useState<'usage' | 'invoices'>('usage');

  const isLoading = (needsUserData && !isAuthenticated) || (!timedOut && (!usage || !stats));
  if (isLoading) {
    return (
      <Stack gap="md" role="status" aria-label="Loading usage">
        <Skeleton height={40} radius="md" />
        <Skeleton height={200} radius="md" />
        <Skeleton height={160} radius="md" />
      </Stack>
    );
  }

  return (
    <Stack gap="lg">
      {/* ── Tab switcher ──────────────────────────────────────── */}
      <SegmentedControl
        value={activeTab}
        onChange={(v) => setActiveTab(v as 'usage' | 'invoices')}
        data={[
          { value: 'usage', label: t('tabs.usage') },
          { value: 'invoices', label: t('tabs.invoices', { count: safeInvoices.length }) },
        ]}
        size="sm"
      />

      {activeTab === 'usage' && (
        <>
          {/* ── Summary cards ──────────────────────────────────── */}
          <Group grow gap="md">
            <Box style={cardStyle}>
              <Text size="xs" c="dimmed" mb={4}>{t('summary.totalTokens')}</Text>
              <Text size="xl" fw={700}>{formatTokens(safeStats.totalTokens)}</Text>
            </Box>
            <Box style={cardStyle}>
              <Text size="xs" c="dimmed" mb={4}>{t('summary.totalCost')}</Text>
              <Text size="xl" fw={700}>{formatCost(safeStats.totalCostMicrodollars)}</Text>
            </Box>
            <Box style={cardStyle}>
              <Text size="xs" c="dimmed" mb={4}>{t('summary.builds30d')}</Text>
              <Text size="xl" fw={700}>{safeUsage.totalBuilds}</Text>
            </Box>
            <Box style={cardStyle}>
              <Text size="xs" c="dimmed" mb={4}>{t('summary.modelsUsed')}</Text>
              <Text size="xl" fw={700}>{safeUsage.models.length}</Text>
            </Box>
          </Group>

          {/* ── Daily token usage (area chart) ─────────────────── */}
          <Box style={cardStyle}>
            <Text size="sm" fw={600} mb="sm">{t('charts.dailyTokensTitle')}</Text>
            {chartData.every((d) => d.tokens === 0) ? (
              <Text size="xs" c="dimmed" ta="center" py="xl">{t('charts.noUsage')}</Text>
            ) : (
              <ResponsiveContainer width="100%" height={isMobile ? 140 : 200}>
                <AreaChart data={chartData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="tokenGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={chartColors.tokens} stopOpacity={0.3} />
                      <stop offset="95%" stopColor={chartColors.tokens} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={chartColors.grid} strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: chartColors.text }} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 10, fill: chartColors.text }} tickFormatter={formatTokens} width={48} />
                  <RTooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#1a1a2e' : '#fff',
                      border: `1px solid ${chartColors.border}`,
                      borderRadius: 8, fontSize: 12,
                    }}
                    formatter={(value) => [formatTokens(Number(value)), t('charts.tokens')]}
                    labelFormatter={(label) => t('charts.dateLabel', { label })}
                  />
                  <Area type="monotone" dataKey="tokens" stroke={chartColors.tokens} fill="url(#tokenGrad)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </Box>

          {/* ── Daily cost (bar chart) ─────────────────────────── */}
          <Box style={cardStyle}>
            <Text size="sm" fw={600} mb="sm">{t('charts.dailyCostTitle')}</Text>
            {chartData.every((d) => d.cost === 0) ? (
              <Text size="xs" c="dimmed" ta="center" py="xl">{t('charts.noCost')}</Text>
            ) : (
              <ResponsiveContainer width="100%" height={isMobile ? 120 : 160}>
                <BarChart data={chartData} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={chartColors.grid} strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: chartColors.text }} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 10, fill: chartColors.text }} tickFormatter={(v) => formatCost(v)} width={48} />
                  <RTooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#1a1a2e' : '#fff',
                      border: `1px solid ${chartColors.border}`,
                      borderRadius: 8, fontSize: 12,
                    }}
                    formatter={(value) => [formatCost(Number(value)), t('charts.cost')]}
                  />
                  <Bar dataKey="cost" fill={chartColors.cost} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </Box>

          {/* ── Per-model breakdown table ──────────────────────── */}
          <Box style={cardStyle}>
            <Text size="sm" fw={600} mb="sm">{t('models.title')}</Text>
            {safeUsage.models.length === 0 ? (
              <Text size="xs" c="dimmed" ta="center" py="md">{t('models.empty')}</Text>
            ) : (
              <Table.ScrollContainer minWidth={500}>
                <Table striped={false} highlightOnHover withTableBorder={false}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th style={{ fontSize: 11 }}>{t('models.headers.model')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('models.headers.inputTokens')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('models.headers.outputTokens')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('models.headers.cost')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('models.headers.builds')}</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {safeUsage.models.map((m) => (
                      <Table.Tr key={m.model}>
                        <Table.Td>
                          <Group gap={6} wrap="nowrap">
                            <Text size="xs" fw={500}>{m.model}</Text>
                          </Group>
                        </Table.Td>
                        <Table.Td style={{ textAlign: 'right' }}>
                          <Text size="xs" c="dimmed">{formatTokens(m.inputTokens)}</Text>
                        </Table.Td>
                        <Table.Td style={{ textAlign: 'right' }}>
                          <Text size="xs" c="dimmed">{formatTokens(m.outputTokens)}</Text>
                        </Table.Td>
                        <Table.Td style={{ textAlign: 'right' }}>
                          <Badge size="xs" variant="light" color="teal">{formatCost(m.cost)}</Badge>
                        </Table.Td>
                        <Table.Td style={{ textAlign: 'right' }}>
                          <Text size="xs" c="dimmed">{m.builds}</Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            )}
          </Box>
        </>
      )}

      {activeTab === 'invoices' && (
        <>
          {/* ── Invoice filter ─────────────────────────────────── */}
          <Group justify="flex-end">
            <SegmentedControl
              size="xs"
              value={invoiceFilter}
              onChange={(v) => setInvoiceFilter(v as 'all' | 'current' | 'closed')}
              data={[
                { value: 'all', label: t('invoiceFilters.all', { count: safeInvoices.length }) },
                { value: 'current', label: t('invoiceFilters.current') },
                { value: 'closed', label: t('invoiceFilters.closed') },
              ]}
            />
          </Group>

          {filteredInvoices.length === 0 ? (
            <Box style={cardStyle}>
              <Text size="xs" c="dimmed" ta="center" py="xl">
                {safeInvoices.length === 0
                  ? t('invoices.empty.noInvoices')
                  : t('invoices.empty.noFilteredInvoices', { filter: t(`invoiceFilters.${invoiceFilter}`) })}
              </Text>
            </Box>
          ) : (
            <Box style={cardStyle}>
              <Table.ScrollContainer minWidth={500}>
                <Table striped={false} highlightOnHover withTableBorder={false}>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th style={{ fontSize: 11 }}>{t('invoices.headers.period')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'center' }}>{t('invoices.headers.status')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('invoices.headers.builds')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('invoices.headers.models')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('invoices.headers.tokens')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('invoices.headers.grossCost')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}>{t('invoices.headers.due')}</Table.Th>
                      <Table.Th style={{ fontSize: 11, textAlign: 'right' }}></Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {filteredInvoices.map((inv) => {
                      const [y, m] = inv.period.split('-');
                      const label = new Date(Number(y), Number(m) - 1).toLocaleDateString(locale, { year: 'numeric', month: 'long' });
                      return (
                        <Table.Tr key={inv.period}>
                          <Table.Td>
                            <Text size="xs" fw={500}>{label}</Text>
                            <Text size="10px" c="dimmed">{t('invoices.successFailure', { success: inv.successCount, failed: inv.failedCount })}</Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'center' }}>
                            <Badge size="xs" variant="light" color={inv.isCurrent ? 'blue' : 'green'}>
                              {inv.isCurrent ? t('invoiceStatuses.current') : t('invoiceStatuses.closed')}
                            </Badge>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c="dimmed">{inv.builds}</Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c="dimmed">{inv.modelCount}</Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c="dimmed">{formatTokens(inv.tokens)}</Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c="dimmed" style={{ textDecoration: showAllUsers ? 'line-through' : undefined }}>{formatCost(inv.cost)}</Text>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Badge size="xs" variant="light" color={showAllUsers ? 'gray' : 'teal'}>
                              {showAllUsers ? '$0.00' : formatCost(inv.cost)}
                            </Badge>
                          </Table.Td>
                          <Table.Td style={{ textAlign: 'right' }}>
                            <Text size="xs" c="blue" style={{ cursor: 'pointer', whiteSpace: 'nowrap' }} onClick={() => downloadStatement(inv)}>
                              {t('invoices.download')}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>
            </Box>
          )}
        </>
      )}
    </Stack>
  );
}
