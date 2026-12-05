'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Anchor, Code, Group, SegmentedControl, Stack, Table, Text } from '@mantine/core';
import {
  OpsBadge,
  OpsCard,
  OpsOwner,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  ReasonDialog,
  fmtDate,
} from '../../components/AdminOps';
import { domainTone } from '../../components/AdminDelivery.helpers';
import { useAdminParam } from '../../components/useAdminViewState';

const DNS_STATES = ['all', 'pending', 'verified', 'failed'] as const;

type Row = {
  _id: string;
  hostname: string;
  projectId: string;
  userId: string;
  email: string | null;
  type: string;
  deployTarget: string;
  cnameStatus: string | null;
  cnameTarget: string | null;
  tlsStatus: string | null;
  verifiedAt: number | null;
  createdAt: number;
  ageDays: number;
};

type Action = { row: Row; kind: 'requeue' | 'release' };

export function DomainsTab({ externalId }: { externalId: string | null }) {
  const [status, setStatus] = useAdminParam('dns', 'all', DNS_STATES);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = useQuery(
    api.admin.delivery.domains,
    externalId ? { callerExternalId: externalId, status } : 'skip',
  ) as
    | {
        stats: {
          pendingCname: number;
          failedCname: number;
          tlsNotProvisioned: number;
          custom: number;
        };
        rows: Row[];
        truncated: boolean;
      }
    | undefined;

  const requeue = useMutation(api.admin.delivery.requeueDomain);
  const release = useMutation(api.admin.delivery.releaseHostname);

  const onConfirm = async (reason: string) => {
    if (!action || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      const args = {
        callerExternalId: externalId,
        domainId: action.row._id as Id<'projectDomains'>,
        reason,
      };
      if (action.kind === 'requeue') await requeue(args);
      else await release(args);
      setAction(null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <OpsStatStrip cols={4}>
        <OpsStat
          label="Pending CNAMEs"
          value={data?.stats.pendingCname}
          tone={(data?.stats.pendingCname ?? 0) > 0 ? 'info' : 'positive'}
          sublabel="awaiting the user's DNS"
        />
        <OpsStat
          label="Failed CNAMEs"
          value={data?.stats.failedCname}
          tone={(data?.stats.failedCname ?? 0) > 0 ? 'danger' : 'positive'}
        />
        <OpsStat
          label="TLS not provisioned"
          value={data?.stats.tlsNotProvisioned}
          tone={(data?.stats.tlsNotProvisioned ?? 0) > 0 ? 'warning' : 'positive'}
          sublabel="verified but no cert yet"
        />
        <OpsStat label="Custom domains" value={data?.stats.custom} tone="neutral" />
      </OpsStatStrip>

      <OpsCard
        title="Hostnames"
        subtitle="Requeue puts a failed custom domain back into the pending set the verify cron reads — there is no separate retry queue."
        right={
          <SegmentedControl
            size="xs"
            value={status}
            onChange={(v) => setStatus(v as (typeof DNS_STATES)[number])}
            data={[
              { label: 'All', value: 'all' },
              { label: 'Pending', value: 'pending' },
              { label: 'Verified', value: 'verified' },
              { label: 'Failed', value: 'failed' },
            ]}
          />
        }
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          truncated={data?.truncated}
          empty="No domains registered."
          head={
            <Table.Tr>
              <Table.Th>State</Table.Th>
              <Table.Th>Hostname</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Target</Table.Th>
              <Table.Th>Registered</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {(data?.rows ?? []).map((r) => {
            const verdict = domainTone(r);
            return (
              <Table.Tr key={r._id}>
                <Table.Td>
                  <OpsBadge tone={verdict.tone}>{verdict.label}</OpsBadge>
                </Table.Td>
                <Table.Td>
                  <Stack gap={0}>
                    <Anchor
                      href={`https://${r.hostname}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      size="xs"
                    >
                      {r.hostname}
                    </Anchor>
                    <Code style={{ fontSize: 9 }}>{r.projectId}</Code>
                  </Stack>
                </Table.Td>
                <Table.Td>
                  <OpsOwner externalId={r.userId} email={r.email} />
                </Table.Td>
                <Table.Td>
                  <Text size="xs">{r.deployTarget}</Text>
                  {r.cnameTarget && (
                    <Text size="10px" c="dimmed">
                      CNAME → {r.cnameTarget}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {fmtDate(r.createdAt)}
                  </Text>
                  {r.verifiedAt && (
                    <Text size="10px" c="dimmed">
                      verified {fmtDate(r.verifiedAt)}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {r.type === 'cname' && r.cnameStatus !== 'pending' && (
                      <Anchor
                        component="button"
                        type="button"
                        size="xs"
                        onClick={() => {
                          setError(null);
                          setAction({ row: r, kind: 'requeue' });
                        }}
                      >
                        Requeue
                      </Anchor>
                    )}
                    <Anchor
                      component="button"
                      type="button"
                      size="xs"
                      c="red"
                      onClick={() => {
                        setError(null);
                        setAction({ row: r, kind: 'release' });
                      }}
                    >
                      Release
                    </Anchor>
                  </Group>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </OpsTable>
      </OpsCard>

      <ReasonDialog
        opened={!!action}
        onClose={() => setAction(null)}
        busy={busy}
        error={error}
        danger={action?.kind === 'release'}
        confirmWord={action?.kind === 'release' ? 'RELEASE' : undefined}
        title={action?.kind === 'release' ? 'Release hostname' : 'Requeue DNS verification'}
        confirmLabel={action?.kind === 'release' ? 'Release it' : 'Requeue it'}
        description={
          action ? (
            action.kind === 'release' ? (
              <>
                Deletes the domain row for <Code>{action.row.hostname}</Code>, making the hostname
                claimable again and taking the site off that address. The Cloudflare DNS record is
                not touched by this action — clean it up in Cloudflare separately, or the record
                will point at nothing.
              </>
            ) : (
              <>
                Sets <Code>{action.row.hostname}</Code> back to pending so the verification cron
                re-resolves its CNAME on the next tick. If the user still has not pointed DNS at{' '}
                <Code>{action.row.cnameTarget ?? 'the target'}</Code>, it will simply stay pending.
              </>
            )
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
