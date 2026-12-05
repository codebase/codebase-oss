'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Code,
  Group,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
} from '@mantine/core';
import { IconAlertTriangle, IconCoins } from '@tabler/icons-react';
import { numberInputStyles } from '../_theme/formStyles';
import {
  OpsBadge,
  OpsCard,
  OpsOwner,
  OpsGate,
  OpsHeader,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  ReasonDialog,
  fmtDate,
} from './AdminOps';
import { useAdminParam } from './useAdminViewState';
import {
  FLAG_LABEL,
  fmtCredits,
  fmtRate,
  projectedMonthlyCredits,
  requiresTypedConfirm,
  rewardChangeTone,
  type ReferralConfig,
} from './AdminReferrals.helpers';

type Overview = {
  period: string;
  truncated: boolean;
  rewardsTruncated: boolean;
  stages: { click: number; signup: number; conversion: number; hosting: number };
  rates: {
    clickToSignup: number | null;
    signupToConversion: number | null;
    conversionToHosting: number | null;
  };
  creditsGranted: number;
  creditsReversed: number;
  topReferrers: Array<{
    referrerId: string;
    email: string | null;
    externalId: string | null;
    clicks: number;
    signups: number;
    conversions: number;
  }>;
};

type FlagRow = {
  _id: string;
  userId: string;
  email: string | null;
  externalId: string | null;
  reason: string;
  status: string;
  details: unknown;
  flaggedAt: number;
  reviewedAt: number | null;
  creditsAtStake: number;
  rewardCount: number;
};

type RewardRow = {
  _id: string;
  email: string | null;
  externalId: string | null;
  rewardType: string;
  tier: number | null;
  creditsGranted: number;
  planIdAtTime: string | null;
  grantedAt: number;
  deferredUntil: number | null;
  state: 'vesting' | 'due' | 'paid' | 'reversed';
};

const TABS = ['funnel', 'fraud', 'payouts'] as const;
// Funnel and fraud analytics need referral traffic to be worth reading;
// they stay reachable by URL (?tab=funnel, ?tab=fraud) and their tab only
// appears when selected, so the page opens on the payouts & config tab the
// founder actually edits.
const PERIODS = ['week', 'month', 'quarter', 'year'] as const;
const FLAG_STATES = ['pending', 'approved', 'rejected'] as const;
const REWARD_FILTERS = ['all', 'vesting', 'due', 'paid', 'reversed'] as const;

export function AdminReferrals() {
  const externalId = useAdminCallerId();
  const [tab, setTab] = useAdminParam('tab', 'payouts', TABS);
  const args = externalId ? { callerExternalId: externalId } : 'skip';

  const [period, setPeriod] = useAdminParam('period', 'month', PERIODS);
  const [flagStatus, setFlagStatus] = useAdminParam('flag', 'pending', FLAG_STATES);
  const [rewardFilter, setRewardFilter] = useAdminParam('rewards', 'all', REWARD_FILTERS);

  const overview = useQuery(
    api.admin.referrals.overview,
    externalId ? { callerExternalId: externalId, period } : 'skip',
  ) as Overview | undefined;
  const config = useQuery(api.admin.referrals.config, args) as ReferralConfig | undefined;
  const queue = useQuery(
    api.admin.referrals.fraudQueue,
    externalId ? { callerExternalId: externalId, status: flagStatus } : 'skip',
  ) as { rows: FlagRow[]; counts: Record<string, number>; truncated: boolean } | undefined;
  const ledger = useQuery(
    api.admin.referrals.rewards,
    externalId ? { callerExternalId: externalId, filter: rewardFilter } : 'skip',
  ) as
    | {
        totals: { vesting: number; due: number; paid: number; reversed: number };
        rows: RewardRow[];
        truncated: boolean;
      }
    | undefined;

  const reviewFlag = useMutation(api.admin.referrals.reviewFlag);
  const updateConfig = useMutation(api.admin.referrals.updateConfig);

  const [pendingFlag, setPendingFlag] = useState<{ row: FlagRow; decision: 'approved' | 'rejected' } | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Draft config — seeded from the server value once it arrives.
  const [draft, setDraft] = useState<null | {
    conversionReward: number;
    hostingReward: number;
    attributionWindowDays: number;
    dailyRewardCapPerReferrer: number;
  }>(null);
  useEffect(() => {
    if (config && draft === null) {
      setDraft({
        conversionReward: config.conversionReward,
        hostingReward: config.hostingReward,
        attributionWindowDays: config.attributionWindowDays,
        dailyRewardCapPerReferrer: config.dailyRewardCapPerReferrer,
      });
    }
  }, [config, draft]);

  const dirty =
    !!config &&
    !!draft &&
    (draft.conversionReward !== config.conversionReward ||
      draft.hostingReward !== config.hostingReward ||
      draft.attributionWindowDays !== config.attributionWindowDays ||
      draft.dailyRewardCapPerReferrer !== config.dailyRewardCapPerReferrer);

  const needsTypedConfirm =
    !!config &&
    !!draft &&
    (requiresTypedConfirm(config.conversionReward, draft.conversionReward) ||
      requiresTypedConfirm(config.hostingReward, draft.hostingReward) ||
      requiresTypedConfirm(config.dailyRewardCapPerReferrer, draft.dailyRewardCapPerReferrer));

  const currentBurn = overview
    ? projectedMonthlyCredits(
        overview.stages.conversion,
        overview.stages.hosting,
        config?.conversionReward ?? 0,
        config?.hostingReward ?? 0,
      )
    : 0;
  const draftBurn =
    overview && draft
      ? projectedMonthlyCredits(
          overview.stages.conversion,
          overview.stages.hosting,
          draft.conversionReward,
          draft.hostingReward,
        )
      : 0;

  const onReview = async (reason: string) => {
    if (!pendingFlag || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await reviewFlag({
        callerExternalId: externalId,
        flagId: pendingFlag.row._id as Id<'fraudFlags'>,
        decision: pendingFlag.decision,
        reason,
      });
      setPendingFlag(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const onSaveConfig = async (reason: string) => {
    if (!draft || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await updateConfig({ callerExternalId: externalId, ...draft, reason });
      setConfigOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <OpsHeader
        title="Referrals"
        description="Affiliate funnel, the fraud queue the hourly sweep fills, and the Net-30 reward ledger. Reward rates mint credits, so changing them is founder-only."
        right={
          <SegmentedControl
            size="xs"
            value={period}
            onChange={(v) => setPeriod(v as (typeof PERIODS)[number])}
            data={[
              { label: '7d', value: 'week' },
              { label: '30d', value: 'month' },
              { label: '90d', value: 'quarter' },
              { label: '1y', value: 'year' },
            ]}
          />
        }
      />

      <OpsGate signedIn={!!externalId} loading={!!externalId && overview === undefined} />

      <Tabs value={tab} onChange={(v) => setTab((v ?? 'payouts') as (typeof TABS)[number])} keepMounted={false}>
        <Tabs.List>
          {tab === 'funnel' && <Tabs.Tab value="funnel">Funnel</Tabs.Tab>}
          {tab === 'fraud' && (
          <Tabs.Tab
            value="fraud"
            rightSection={
              queue && flagStatus === 'pending' && queue.rows.length > 0 ? (
                <Badge size="xs" color="red" variant="filled">
                  {queue.rows.length}
                </Badge>
              ) : null
            }
          >
            Fraud queue
          </Tabs.Tab>
          )}
          <Tabs.Tab value="payouts">Payouts &amp; config</Tabs.Tab>
        </Tabs.List>

        {/* ── Funnel ─────────────────────────────────────────────── */}
        <Tabs.Panel value="funnel" pt="md">
          <Stack gap="md">
            {overview && (
              <OpsStatStrip cols={6}>
                <OpsStat label="Clicks" value={overview.stages.click} />
                <OpsStat label="Signups" value={overview.stages.signup} tone="info" />
                <OpsStat label="Conversions" value={overview.stages.conversion} tone="positive" />
                <OpsStat label="Hosting" value={overview.stages.hosting} tone="positive" />
                <OpsStat
                  label="Credits minted"
                  value={fmtCredits(overview.creditsGranted)}
                  tone="warning"
                  sublabel={`${fmtCredits(overview.creditsReversed)} reversed`}
                />
                <OpsStat
                  label="Signup → conv."
                  value={fmtRate(overview.rates.signupToConversion)}
                  tone="neutral"
                />
              </OpsStatStrip>
            )}

            {overview?.truncated && (
              <Text size="xs" c="yellow">
                Event window hit the 5,000-row read bound — the funnel counts above are a floor,
                not a total. Narrow the period for exact figures.
              </Text>
            )}
            {overview?.rewardsTruncated && (
              <Text size="xs" c="yellow">
                Reward ledger hit its 2,000-row read bound — credits minted and reversed are a
                floor, not a total.
              </Text>
            )}

            <OpsCard
              title="Funnel stages"
              subtitle="Conversion rates between adjacent stages over the selected window."
            >
              <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
                <StageRate label="Click → signup" rate={overview?.rates.clickToSignup ?? null} />
                <StageRate
                  label="Signup → conversion"
                  rate={overview?.rates.signupToConversion ?? null}
                />
                <StageRate
                  label="Conversion → hosting"
                  rate={overview?.rates.conversionToHosting ?? null}
                />
              </SimpleGrid>
            </OpsCard>

            <OpsCard title="Top referrers" subtitle="Ranked by conversions in the window.">
              <OpsTable
                loading={!!externalId && overview === undefined}
                empty="No referral events in this window."
                head={
                  <Table.Tr>
                    <Table.Th>Referrer</Table.Th>
                    <Table.Th>Clicks</Table.Th>
                    <Table.Th>Signups</Table.Th>
                    <Table.Th>Conversions</Table.Th>
                    <Table.Th>Click → conv.</Table.Th>
                  </Table.Tr>
                }
              >
                {(overview?.topReferrers ?? []).map((r) => (
                  <Table.Tr key={r.referrerId}>
                    <Table.Td>
                      <OpsOwner externalId={r.externalId} email={r.email} />
                    </Table.Td>
                    <Table.Td>{r.clicks.toLocaleString()}</Table.Td>
                    <Table.Td>{r.signups.toLocaleString()}</Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={700} c="green">
                        {r.conversions.toLocaleString()}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {fmtRate(r.clicks > 0 ? r.conversions / r.clicks : null)}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </OpsTable>
            </OpsCard>
          </Stack>
        </Tabs.Panel>

        {/* ── Fraud queue ────────────────────────────────────────── */}
        <Tabs.Panel value="fraud" pt="md">
          <Stack gap="md">
            <Group justify="space-between" wrap="wrap">
              <Text size="sm" c="dimmed">
                Written hourly by <Code>referrals.fraudSweep</Code>. Approving a flag records it as
                real fraud; rejecting clears it as a false positive. Neither action moves credits —
                do that from Users.
              </Text>
              <SegmentedControl
                size="xs"
                value={flagStatus}
                onChange={(v) => setFlagStatus(v as (typeof FLAG_STATES)[number])}
                data={[
                  { label: 'Pending', value: 'pending' },
                  { label: 'Approved', value: 'approved' },
                  { label: 'Rejected', value: 'rejected' },
                ]}
              />
            </Group>

            <OpsCard>
              <OpsTable
                loading={!!externalId && queue === undefined}
                truncated={queue?.truncated}
                empty={
                  flagStatus === 'pending'
                    ? 'Queue is clear — the sweep has raised nothing awaiting review.'
                    : 'No flags in this state.'
                }
                head={
                  <Table.Tr>
                    <Table.Th>Signal</Table.Th>
                    <Table.Th>User</Table.Th>
                    <Table.Th>Flagged</Table.Th>
                    <Table.Th>Credits at stake</Table.Th>
                    <Table.Th>Evidence</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                }
              >
                {(queue?.rows ?? []).map((f) => (
                  <Table.Tr key={f._id}>
                    <Table.Td>
                      <OpsBadge tone={f.reason === 'self-referral' ? 'danger' : 'warning'}>
                        {FLAG_LABEL[f.reason] ?? f.reason}
                      </OpsBadge>
                    </Table.Td>
                    <Table.Td>
                      <OpsOwner externalId={f.externalId} email={f.email} />
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {fmtDate(f.flaggedAt)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {fmtCredits(f.creditsAtStake)}
                      </Text>
                      <Text size="10px" c="dimmed">
                        over {f.rewardCount} reward{f.rewardCount === 1 ? '' : 's'}
                      </Text>
                    </Table.Td>
                    <Table.Td style={{ maxWidth: 280 }}>
                      <Code
                        block
                        style={{ fontSize: 10, maxHeight: 90, overflow: 'auto', margin: 0 }}
                      >
                        {f.details ? JSON.stringify(f.details, null, 1) : '—'}
                      </Code>
                    </Table.Td>
                    <Table.Td>
                      {f.status === 'pending' && (
                        <Group gap="xs" wrap="nowrap">
                          <Anchor
                            component="button"
                            type="button"
                            size="xs"
                            c="red"
                            onClick={() => {
                              setError(null);
                              setPendingFlag({ row: f, decision: 'approved' });
                            }}
                          >
                            Confirm fraud
                          </Anchor>
                          <Anchor
                            component="button"
                            type="button"
                            size="xs"
                            c="dimmed"
                            onClick={() => {
                              setError(null);
                              setPendingFlag({ row: f, decision: 'rejected' });
                            }}
                          >
                            Dismiss
                          </Anchor>
                        </Group>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </OpsTable>
            </OpsCard>
          </Stack>
        </Tabs.Panel>

        {/* ── Payouts & config ───────────────────────────────────── */}
        <Tabs.Panel value="payouts" pt="md">
          <Stack gap="md">
            {ledger && (
              <OpsStatStrip cols={4}>
                <OpsStat
                  label="Vesting"
                  value={fmtCredits(ledger.totals.vesting)}
                  tone="info"
                  sublabel="Net-30, not yet due"
                />
                <OpsStat
                  label="Due unpaid"
                  value={fmtCredits(ledger.totals.due)}
                  tone={ledger.totals.due > 0 ? 'warning' : 'positive'}
                  sublabel="vested, awaiting the payout cron"
                />
                <OpsStat label="Paid" value={fmtCredits(ledger.totals.paid)} tone="positive" />
                <OpsStat
                  label="Reversed"
                  value={fmtCredits(ledger.totals.reversed)}
                  tone="neutral"
                  sublabel="clawed back"
                />
              </OpsStatStrip>
            )}

            <OpsCard
              title="Reward configuration"
              subtitle="Founder-only. These four numbers decide how many credits every referral mints."
              right={
                <Button
                  size="xs"
                  leftSection={<IconCoins size={14} />}
                  disabled={!dirty}
                  onClick={() => {
                    setError(null);
                    setConfigOpen(true);
                  }}
                >
                  Review &amp; apply
                </Button>
              }
            >
              {config && draft ? (
                <Stack gap="sm">
                  {!config.seeded && (
                    <Text size="xs" c="dimmed">
                      No config row exists yet — the values below are the in-code defaults and will
                      be written on first save.
                    </Text>
                  )}
                  <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }} spacing="md">
                    <NumberInput
                      label="Conversion reward"
                      description="credits per paid conversion"
                      value={draft.conversionReward}
                      min={0}
                      step={100}
                      styles={numberInputStyles}
                      onChange={(v) =>
                        setDraft({ ...draft, conversionReward: Number(v) || 0 })
                      }
                    />
                    <NumberInput
                      label="Hosting reward"
                      description="credits per hosting activation"
                      value={draft.hostingReward}
                      min={0}
                      step={100}
                      styles={numberInputStyles}
                      onChange={(v) => setDraft({ ...draft, hostingReward: Number(v) || 0 })}
                    />
                    <NumberInput
                      label="Attribution window"
                      description="days a click stays attributable"
                      value={draft.attributionWindowDays}
                      min={1}
                      max={365}
                      styles={numberInputStyles}
                      onChange={(v) =>
                        setDraft({ ...draft, attributionWindowDays: Number(v) || 1 })
                      }
                    />
                    <NumberInput
                      label="Daily cap per referrer"
                      description="credits/day ceiling"
                      value={draft.dailyRewardCapPerReferrer}
                      min={0}
                      step={1000}
                      styles={numberInputStyles}
                      onChange={(v) =>
                        setDraft({ ...draft, dailyRewardCapPerReferrer: Number(v) || 0 })
                      }
                    />
                  </SimpleGrid>

                  {overview && (
                    <Alert
                      color={
                        rewardChangeTone(config.conversionReward, draft.conversionReward) ===
                        'danger'
                          ? 'red'
                          : dirty
                            ? 'yellow'
                            : 'gray'
                      }
                      variant="light"
                      icon={<IconAlertTriangle size={16} />}
                    >
                      <Text size="xs">
                        At the observed {overview.period} volume (
                        {overview.stages.conversion.toLocaleString()} conversions,{' '}
                        {overview.stages.hosting.toLocaleString()} hosting activations), this
                        config mints <strong>{fmtCredits(currentBurn)}</strong> credits per period.
                        {dirty && (
                          <>
                            {' '}
                            The pending change makes that{' '}
                            <strong>{fmtCredits(draftBurn)}</strong> —{' '}
                            {draftBurn >= currentBurn ? '+' : ''}
                            {fmtCredits(draftBurn - currentBurn)}.
                          </>
                        )}
                      </Text>
                    </Alert>
                  )}

                  <Text size="xs" c="dimmed">
                    Tier bonuses are configured in code (
                    {config.tiers.map((t) => `${t.threshold}→${t.bonusCredits}`).join(', ')}) and
                    are not editable here — they are lumpy one-off grants, and folding them into a
                    per-period rate would misrepresent the liability.
                  </Text>
                </Stack>
              ) : (
                <Text c="dimmed" size="sm">
                  Loading…
                </Text>
              )}
            </OpsCard>

            <OpsCard
              title="Reward ledger"
              right={
                <SegmentedControl
                  size="xs"
                  value={rewardFilter}
                  onChange={(v) => setRewardFilter(v as (typeof REWARD_FILTERS)[number])}
                  data={[
                    { label: 'All', value: 'all' },
                    { label: 'Vesting', value: 'vesting' },
                    { label: 'Due', value: 'due' },
                    { label: 'Paid', value: 'paid' },
                    { label: 'Reversed', value: 'reversed' },
                  ]}
                />
              }
            >
              <OpsTable
                loading={!!externalId && ledger === undefined}
                truncated={ledger?.truncated}
                empty="No rewards granted yet."
                head={
                  <Table.Tr>
                    <Table.Th>State</Table.Th>
                    <Table.Th>Referrer</Table.Th>
                    <Table.Th>Type</Table.Th>
                    <Table.Th>Credits</Table.Th>
                    <Table.Th>Granted</Table.Th>
                    <Table.Th>Vests</Table.Th>
                  </Table.Tr>
                }
              >
                {(ledger?.rows ?? []).map((r) => (
                  <Table.Tr key={r._id}>
                    <Table.Td>
                      <OpsBadge
                        tone={
                          r.state === 'paid'
                            ? 'positive'
                            : r.state === 'reversed'
                              ? 'danger'
                              : r.state === 'due'
                                ? 'warning'
                                : 'info'
                        }
                      >
                        {r.state}
                      </OpsBadge>
                    </Table.Td>
                    <Table.Td>
                      <OpsOwner externalId={r.externalId} email={r.email} />
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c={r.rewardType === 'conversion_reversal' ? 'red' : undefined}>
                        {r.rewardType}
                        {r.tier !== null ? ` (tier ${r.tier})` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {fmtCredits(r.creditsGranted)}
                      </Text>
                      {r.planIdAtTime && (
                        <Text size="10px" c="dimmed">
                          {r.planIdAtTime}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {fmtDate(r.grantedAt)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {fmtDate(r.deferredUntil)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </OpsTable>
            </OpsCard>
          </Stack>
        </Tabs.Panel>
      </Tabs>

      <ReasonDialog
        opened={!!pendingFlag}
        onClose={() => setPendingFlag(null)}
        busy={busy}
        error={error}
        danger={pendingFlag?.decision === 'approved'}
        title={
          pendingFlag?.decision === 'approved' ? 'Confirm fraud signal' : 'Dismiss fraud signal'
        }
        confirmLabel={pendingFlag?.decision === 'approved' ? 'Confirm fraud' : 'Dismiss flag'}
        description={
          pendingFlag ? (
            <>
              {FLAG_LABEL[pendingFlag.row.reason] ?? pendingFlag.row.reason} on{' '}
              <strong>{pendingFlag.row.email ?? pendingFlag.row.userId}</strong>, with{' '}
              {fmtCredits(pendingFlag.row.creditsAtStake)} credits granted across{' '}
              {pendingFlag.row.rewardCount} rewards.{' '}
              {pendingFlag.decision === 'approved'
                ? 'Confirming records this as real fraud. It does not claw back credits — do that from Users so the debit carries its own audit row.'
                : 'Dismissing clears the flag as a false positive. The sweep may re-raise it if the underlying signal persists.'}
            </>
          ) : null
        }
        onConfirm={onReview}
      />

      <ReasonDialog
        opened={configOpen}
        onClose={() => setConfigOpen(false)}
        busy={busy}
        error={error}
        danger
        confirmWord={needsTypedConfirm ? 'INCREASE' : undefined}
        title="Apply reward configuration"
        confirmLabel="Apply configuration"
        description={
          <>
            Changing these values changes how many credits every future referral mints. At current
            volume that moves the period cost from <strong>{fmtCredits(currentBurn)}</strong> to{' '}
            <strong>{fmtCredits(draftBurn)}</strong> credits.
            {needsTypedConfirm && ' This is an increase of 50% or more on at least one rate.'}
          </>
        }
        onConfirm={onSaveConfig}
      />
    </Stack>
  );
}

function StageRate({ label, rate }: { label: string; rate: number | null }) {
  return (
    <Stack gap={0}>
      <Text size="10px" c="dimmed" fw={700} style={{ letterSpacing: '0.06em', textTransform: 'uppercase' }}>
        {label}
      </Text>
      <Text size="26px" fw={700} style={{ fontVariantNumeric: 'tabular-nums' }}>
        {fmtRate(rate)}
      </Text>
    </Stack>
  );
}
