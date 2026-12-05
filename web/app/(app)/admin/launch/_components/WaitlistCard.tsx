'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Alert, Anchor, Code, SegmentedControl, Stack, Table, Text } from '@mantine/core';
import { IconMailForward } from '@tabler/icons-react';
import {
  OpsBadge,
  OpsCard,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  ReasonDialog,
  fmtDate,
} from '../../components/AdminOps';

type Row = {
  _id: string;
  email: string;
  source: string | null;
  referrer: string | null;
  status: string;
  createdAt: number;
};

type Filter = 'all' | 'pending' | 'confirmed' | 'invited';

/**
 * The waitlist is the queue that feeds the invite chain this page already
 * owns, so it lives here rather than behind its own route.
 */
export function WaitlistCard({ externalId }: { externalId: string | null }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ email: string; code: string } | null>(null);

  const data = useQuery(
    api.admin.invites.waitlist,
    externalId
      ? { callerExternalId: externalId, ...(filter === 'all' ? {} : { status: filter }) }
      : 'skip',
  ) as
    | {
        counts: { pending: number; confirmed: number; invited: number };
        bySource: Array<{ source: string; count: number }>;
        rows: Row[];
        truncated: boolean;
      }
    | undefined;

  const markInvited = useMutation(api.admin.invites.markInvited);

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      const res = (await markInvited({
        callerExternalId: externalId,
        waitlistId: target._id as Id<'waitlist'>,
        reason,
      })) as { code: string | null };
      if (res.code) setIssued({ email: target.email, code: res.code });
      setTarget(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <OpsStatStrip cols={4}>
        <OpsStat label="Pending" value={data?.counts.pending} tone="info" />
        <OpsStat label="Confirmed" value={data?.counts.confirmed} tone="positive" />
        <OpsStat label="Invited" value={data?.counts.invited} tone="neutral" />
        <OpsStat
          label="Top source"
          value={data?.bySource[0]?.source ?? '—'}
          tone="neutral"
          sublabel={data?.bySource[0] ? `${data.bySource[0].count} signups` : undefined}
        />
      </OpsStatStrip>

      {issued && (
        <Alert color="green" variant="light" icon={<IconMailForward size={18} />}>
          <Text size="sm">
            Invite code <Code>{issued.code}</Code> issued for <strong>{issued.email}</strong>. This
            page does not send email — copy the code and send it, or the entry will read as invited
            with nothing delivered.
          </Text>
        </Alert>
      )}

      <OpsCard
        title="Waitlist"
        subtitle="Marking someone invited mints a real invite code attributed to you, so the label and the entitlement can never drift apart."
        right={
          <SegmentedControl
            size="xs"
            value={filter}
            onChange={(v) => setFilter(v as Filter)}
            data={[
              { label: 'All', value: 'all' },
              { label: 'Pending', value: 'pending' },
              { label: 'Confirmed', value: 'confirmed' },
              { label: 'Invited', value: 'invited' },
            ]}
          />
        }
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          truncated={data?.truncated}
          empty="Nobody on the waitlist yet."
          head={
            <Table.Tr>
              <Table.Th>Status</Table.Th>
              <Table.Th>Email</Table.Th>
              <Table.Th>Source</Table.Th>
              <Table.Th>Joined</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {(data?.rows ?? []).map((r) => (
            <Table.Tr key={r._id}>
              <Table.Td>
                <OpsBadge
                  tone={
                    r.status === 'invited'
                      ? 'positive'
                      : r.status === 'confirmed'
                        ? 'info'
                        : 'neutral'
                  }
                >
                  {r.status}
                </OpsBadge>
              </Table.Td>
              <Table.Td>
                <Text size="xs">{r.email}</Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" c="dimmed">
                  {r.source ?? 'direct'}
                </Text>
                {r.referrer && (
                  <Text size="10px" c="dimmed" style={{ wordBreak: 'break-all' }}>
                    {r.referrer}
                  </Text>
                )}
              </Table.Td>
              <Table.Td>
                <Text size="xs" c="dimmed">
                  {fmtDate(r.createdAt)}
                </Text>
              </Table.Td>
              <Table.Td>
                {r.status !== 'invited' && (
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    onClick={() => {
                      setError(null);
                      setTarget(r);
                    }}
                  >
                    Issue invite
                  </Anchor>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </OpsTable>
      </OpsCard>

      <ReasonDialog
        opened={!!target}
        onClose={() => setTarget(null)}
        busy={busy}
        error={error}
        title="Issue invite code"
        confirmLabel="Mint the code"
        description={
          target ? (
            <>
              Mints a single-use invite code attributed to your account and marks{' '}
              <strong>{target.email}</strong> invited. The code is shown once here — this page does
              not send email, so copy it and send it yourself.
            </>
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
