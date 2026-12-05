'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import {
  Anchor,
  Code,
  SegmentedControl,
  Stack,
  Table,
  Text,
} from '@mantine/core';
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

const TOPUP_FILTERS = ['all', 'granted', 'refunded'] as const;

type Topup = {
  _id: string;
  userId: string;
  email: string | null;
  sessionId: string;
  packId: string;
  credits: number;
  grantedAt: number;
  refundedAt: number | null;
};

export function AdminBilling() {
  const externalId = useAdminCallerId();
  const [filter, setFilter] = useAdminParam('topups', 'all', TOPUP_FILTERS);
  const [topupTarget, setTopupTarget] = useState<Topup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const topups = useQuery(
    api.admin.billing.topups,
    externalId ? { callerExternalId: externalId, filter } : 'skip',
  ) as
    | {
        totals: {
          credits30d: number;
          count30d: number;
          refunded30d: number;
          refundedCredits30d: number;
        };
        rows: Topup[];
        truncated: boolean;
      }
    | undefined;

  const reverse = useMutation(api.admin.billing.reverseTopup);

  const onReverse = async (reason: string) => {
    if (!topupTarget || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await reverse({
        callerExternalId: externalId,
        topupId: topupTarget._id as Id<'creditTopups'>,
        reason,
      });
      setTopupTarget(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <OpsHeader
        title="Billing ops"
        description="Credit top-up reconciliation. Reversing a purchase debits a balance the customer paid for, so it is founder-only and refuses to drive a balance negative."
      />

      <OpsGate signedIn={!!externalId} loading={!!externalId && topups === undefined} />

      <OpsStatStrip cols={2}>
        <OpsStat
          label="Top-ups 30d"
          value={topups?.totals.count30d}
          tone="neutral"
          sublabel={`${(topups?.totals.credits30d ?? 0).toLocaleString()} credits net`}
        />
        <OpsStat
          label="Refunds 30d"
          value={topups?.totals.refunded30d}
          tone={(topups?.totals.refunded30d ?? 0) > 0 ? 'warning' : 'positive'}
          sublabel={`${(topups?.totals.refundedCredits30d ?? 0).toLocaleString()} credits reversed`}
        />
      </OpsStatStrip>

      <OpsCard
        title="Credit top-up purchases"
        subtitle="Reversing debits a balance the customer paid for — founder-only, and it refuses rather than driving a balance negative."
        right={
          <SegmentedControl
            size="xs"
            value={filter}
            onChange={(v) => setFilter(v as (typeof TOPUP_FILTERS)[number])}
            data={[
              { label: 'All', value: 'all' },
              { label: 'Granted', value: 'granted' },
              { label: 'Refunded', value: 'refunded' },
            ]}
          />
        }
      >
        <OpsTable
          loading={!!externalId && topups === undefined}
          truncated={topups?.truncated}
          empty="No credit top-ups purchased."
          head={
            <Table.Tr>
              <Table.Th>State</Table.Th>
              <Table.Th>Buyer</Table.Th>
              <Table.Th>Pack</Table.Th>
              <Table.Th>Credits</Table.Th>
              <Table.Th>Purchased</Table.Th>
              <Table.Th>Checkout session</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {(topups?.rows ?? []).map((r) => (
            <Table.Tr key={r._id}>
              <Table.Td>
                <OpsBadge tone={r.refundedAt ? 'neutral' : 'positive'}>
                  {r.refundedAt ? 'refunded' : 'granted'}
                </OpsBadge>
              </Table.Td>
              <Table.Td>
                <OpsOwner externalId={r.userId} email={r.email} />
              </Table.Td>
              <Table.Td>
                <Text size="xs">{r.packId}</Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" fw={600}>
                  {r.credits.toLocaleString()}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" c="dimmed">
                  {fmtDate(r.grantedAt)}
                </Text>
                {r.refundedAt && (
                  <Text size="10px" c="dimmed">
                    reversed {fmtDate(r.refundedAt)}
                  </Text>
                )}
              </Table.Td>
              <Table.Td>
                <Code style={{ fontSize: 9 }}>{r.sessionId}</Code>
              </Table.Td>
              <Table.Td>
                {!r.refundedAt && (
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    c="red"
                    onClick={() => {
                      setError(null);
                      setTopupTarget(r);
                    }}
                  >
                    Reverse
                  </Anchor>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </OpsTable>
      </OpsCard>
      <ReasonDialog
        opened={!!topupTarget}
        onClose={() => setTopupTarget(null)}
        busy={busy}
        error={error}
        danger
        confirmWord="REVERSE"
        title="Reverse credit top-up"
        confirmLabel="Reverse the grant"
        description={
          topupTarget ? (
            <>
              Debits <strong>{topupTarget.credits.toLocaleString()}</strong> credits from{' '}
              {topupTarget.email ?? topupTarget.userId} and marks the purchase refunded. If they
              have already spent the credits this will be refused rather than leaving a negative
              balance that blocks every future build.
            </>
          ) : null
        }
        onConfirm={onReverse}
      />
    </Stack>
  );
}
