'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Alert, Anchor, Group, SegmentedControl, Stack, Table, Text } from '@mantine/core';
import { IconScale } from '@tabler/icons-react';
import {
  OpsBadge,
  OpsCard,
  OpsGate,
  OpsHeader,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  ReasonDialog,
  fmtDate,
  type Tone,
} from './AdminOps';
import { slaTone, type PrivacyRow } from './AdminPrivacy.helpers';
import { useAdminParam } from './useAdminViewState';

const FILTERS = ['all', 'pending_review', 'completed'] as const;

type Stats = {
  open: number;
  openDeletions: number;
  openExports: number;
  breaching: number;
  oldestOpenDays: number;
  completed30d: number;
  medianTurnaroundDays: number | null;
  slaDays: number;
};

type Filter = 'all' | 'pending_review' | 'completed';

export function AdminPrivacy() {
  const externalId = useAdminCallerId();
  const [filter, setFilter] = useAdminParam('status', 'all', FILTERS);
  const [target, setTarget] = useState<PrivacyRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stats = useQuery(
    api.admin.privacy.stats,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as Stats | undefined;

  const queue = useQuery(
    api.admin.privacy.queue,
    externalId
      ? {
          callerExternalId: externalId,
          ...(filter === 'all' ? {} : { status: filter }),
        }
      : 'skip',
  ) as { rows: PrivacyRow[]; truncated: boolean } | undefined;

  const resolve = useMutation(api.admin.privacy.resolve);

  const rows = useMemo(() => queue?.rows ?? [], [queue]);

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await resolve({
        callerExternalId: externalId,
        requestId: target._id as Id<'privacyRequests'>,
        confirmation:
          target.requestType === 'delete_account'
            ? 'Account data erased and retention notice honoured.'
            : 'Export delivered to the requester.',
        reason,
      });
      setTarget(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <OpsHeader
        title="Privacy requests"
        description={
          <>
            Data-subject requests filed from <code>/settings</code>. GDPR Art. 12(3) allows one
            month to respond, so anything older than 30 days is a live compliance breach — those
            rows are red and sort to the top.
          </>
        }
        right={
          <SegmentedControl
            size="xs"
            value={filter}
            onChange={(v) => setFilter(v as Filter)}
            data={[
              { label: 'All', value: 'all' },
              { label: 'Open', value: 'pending_review' },
              { label: 'Completed', value: 'completed' },
            ]}
          />
        }
      />

      <OpsGate signedIn={!!externalId} loading={!!externalId && stats === undefined} />

      {stats && (
        <>
          <OpsStatStrip cols={5}>
            <OpsStat
              label="Open"
              value={stats.open}
              tone={stats.open > 0 ? 'warning' : 'positive'}
              sublabel={`${stats.openDeletions} deletion · ${stats.openExports} export`}
            />
            <OpsStat
              label="Breaching SLA"
              value={stats.breaching}
              tone={stats.breaching > 0 ? 'danger' : 'positive'}
              sublabel={`over ${stats.slaDays} days`}
            />
            <OpsStat
              label="Oldest open"
              value={stats.open > 0 ? `${stats.oldestOpenDays}d` : '—'}
              tone={slaTone(stats.oldestOpenDays, stats.slaDays)}
              sublabel="since requested"
            />
            <OpsStat label="Completed 30d" value={stats.completed30d} tone="info" />
            <OpsStat
              label="Median turnaround"
              value={
                stats.medianTurnaroundDays === null ? '—' : `${stats.medianTurnaroundDays}d`
              }
              tone="neutral"
              sublabel="last 30 days"
            />
          </OpsStatStrip>

          {stats.breaching > 0 && (
            <Alert color="red" variant="light" icon={<IconScale size={18} />}>
              <Text size="sm">
                <strong>
                  {stats.breaching} request{stats.breaching === 1 ? '' : 's'} past the{' '}
                  {stats.slaDays}-day statutory deadline.
                </strong>{' '}
                Resolve these first. The audit row this page writes is the evidence that the
                request was handled — resolving without it leaves no defensible record.
              </Text>
            </Alert>
          )}
        </>
      )}

      <OpsCard
        title="Request queue"
        subtitle="Open requests first, oldest first. Snapshot contents are never shown here — only whether one exists."
      >
        <OpsTable
          loading={!!externalId && queue === undefined}
          truncated={queue?.truncated}
          empty="No privacy requests on record."
          head={
            <Table.Tr>
              <Table.Th>Status</Table.Th>
              <Table.Th>Type</Table.Th>
              <Table.Th>Requester</Table.Th>
              <Table.Th>Requested</Table.Th>
              <Table.Th>Age</Table.Th>
              <Table.Th>Snapshot</Table.Th>
              <Table.Th>Resolution</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {rows.map((r) => {
            const open = r.status === 'pending_review';
            const tone: Tone = open ? slaTone(r.ageDays, 30) : 'positive';
            return (
              <Table.Tr key={r._id}>
                <Table.Td>
                  <OpsBadge tone={tone}>{open ? 'open' : 'completed'}</OpsBadge>
                </Table.Td>
                <Table.Td>
                  <OpsBadge tone={r.requestType === 'delete_account' ? 'danger' : 'info'}>
                    {r.requestType === 'delete_account' ? 'deletion' : 'export'}
                  </OpsBadge>
                </Table.Td>
                <Table.Td>
                  <Stack gap={0}>
                    <Text size="xs">{r.email ?? '(no email on file)'}</Text>
                    <Text size="10px" c="dimmed" style={{ fontFamily: 'monospace' }}>
                      {r.externalId}
                    </Text>
                  </Stack>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {fmtDate(r.requestedAt)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" fw={600} c={tone === 'danger' ? 'red' : undefined}>
                    {r.ageDays}d
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {r.hasSnapshot ? `${(r.snapshotBytes / 1024).toFixed(1)} KB stored` : '—'}
                  </Text>
                </Table.Td>
                <Table.Td style={{ maxWidth: 260 }}>
                  {open ? (
                    <Text size="xs" c="dimmed">
                      —
                    </Text>
                  ) : (
                    <Stack gap={0}>
                      <Text size="xs">{r.confirmation ?? '—'}</Text>
                      <Text size="10px" c="dimmed">
                        {fmtDate(r.completedAt)} · {r.reason ?? 'no reason recorded'}
                      </Text>
                    </Stack>
                  )}
                </Table.Td>
                <Table.Td>
                  {open && (
                    <Anchor
                      component="button"
                      type="button"
                      size="xs"
                      onClick={() => {
                        setError(null);
                        setTarget(r);
                      }}
                    >
                      Resolve
                    </Anchor>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </OpsTable>
      </OpsCard>

      <Group gap={6}>
        <Text size="xs" c="dimmed">
          Retention notices shown to requesters are stored per row and are reproduced verbatim in
          the audit trail.
        </Text>
      </Group>

      <ReasonDialog
        opened={!!target}
        onClose={() => setTarget(null)}
        busy={busy}
        error={error}
        danger={target?.requestType === 'delete_account'}
        confirmWord={target?.requestType === 'delete_account' ? 'ERASE' : undefined}
        confirmLabel={
          target?.requestType === 'delete_account' ? 'Mark erasure complete' : 'Mark export delivered'
        }
        title={
          target?.requestType === 'delete_account'
            ? 'Confirm account erasure'
            : 'Confirm data export'
        }
        description={
          target?.requestType === 'delete_account' ? (
            <>
              Marking this complete asserts that <strong>{target?.email ?? target?.externalId}</strong>{' '}
              has had their personal data erased, subject to the retention notice they were given:{' '}
              <em>{target?.retentionNotice}</em>. This is founder-only because the assertion is
              irreversible and legally load-bearing — do not tick it before the erasure has actually
              run.
            </>
          ) : (
            <>
              Marking this complete asserts the export was delivered to{' '}
              <strong>{target?.email ?? target?.externalId}</strong>. Retention notice on file:{' '}
              <em>{target?.retentionNotice}</em>.
            </>
          )
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
