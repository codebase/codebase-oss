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
import { badgeTone, riskLabel } from '../../components/AdminModeration.helpers';
import { useAdminParam } from '../../components/useAdminViewState';

const VIEWS = ['live', 'down'] as const;

type Row = {
  _id: string;
  projectId: string;
  userId: string;
  email: string | null;
  title: string;
  description: string;
  tags: string[];
  isPublished: boolean;
  publishedAt: number;
  unpublishedAt: number | null;
  viewCount: number;
  forkCount: number;
  securityBadge: string;
  sastClean: boolean | null;
  publisherVerified: boolean;
  hostnames: string[];
};

export function SitesTab({ externalId }: { externalId: string | null }) {
  const [view, setView] = useAdminParam('published', 'live', VIEWS);
  const showPublished = view === 'live';
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = useQuery(
    api.admin.moderation.publishedQueue,
    externalId ? { callerExternalId: externalId, published: showPublished } : 'skip',
  ) as { rows: Row[]; truncated: boolean } | undefined;

  const takedown = useMutation(api.admin.moderation.takedown);
  const restore = useMutation(api.admin.moderation.restore);

  const rows = data?.rows ?? [];
  const flagged = rows.filter((r) => r.securityBadge === 'warnings' || r.sastClean === false).length;

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      const args = {
        callerExternalId: externalId,
        publishedId: target._id as Id<'publishedProjects'>,
        reason,
      };
      if (target.isPublished) await takedown(args);
      else await restore(args);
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
        <OpsStat
          label={showPublished ? 'Live sites' : 'Taken down'}
          value={rows.length}
          tone={showPublished ? 'info' : 'neutral'}
          sublabel={data?.truncated ? 'first page only' : 'all rows'}
        />
        <OpsStat
          label="Security-flagged"
          value={flagged}
          tone={flagged > 0 ? 'warning' : 'positive'}
          sublabel="warnings badge or failed SAST"
        />
        <OpsStat
          label="Total views"
          value={rows.reduce((n, r) => n + r.viewCount, 0)}
          tone="neutral"
        />
        <OpsStat
          label="Verified publishers"
          value={rows.filter((r) => r.publisherVerified).length}
          tone="positive"
        />
      </OpsStatStrip>

      <OpsCard
        title={showPublished ? 'Live published sites' : 'Taken-down sites'}
        subtitle="Takedown flips the flag the public list and router read. The CDN snapshot is purged separately — see Delivery."
        right={
          <SegmentedControl
            size="xs"
            value={view}
            onChange={(v) => setView((v ?? 'live') as (typeof VIEWS)[number])}
            data={[
              { label: 'Live', value: 'live' },
              { label: 'Taken down', value: 'down' },
            ]}
          />
        }
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          truncated={data?.truncated}
          empty={showPublished ? 'No published sites.' : 'Nothing has been taken down.'}
          head={
            <Table.Tr>
              <Table.Th>Risk</Table.Th>
              <Table.Th>Site</Table.Th>
              <Table.Th>Publisher</Table.Th>
              <Table.Th>Hostnames</Table.Th>
              <Table.Th>Reach</Table.Th>
              <Table.Th>{showPublished ? 'Published' : 'Removed'}</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {rows.map((r) => (
            <Table.Tr key={r._id}>
              <Table.Td>
                <OpsBadge tone={badgeTone(r.securityBadge, r.sastClean)}>
                  {riskLabel(r.securityBadge, r.sastClean)}
                </OpsBadge>
              </Table.Td>
              <Table.Td style={{ maxWidth: 260 }}>
                <Stack gap={0}>
                  <Text size="xs" fw={600}>
                    {r.title}
                  </Text>
                  <Text size="10px" c="dimmed" lineClamp={2}>
                    {r.description || '—'}
                  </Text>
                  {r.tags.length > 0 && (
                    <Text size="10px" c="dimmed">
                      {r.tags.slice(0, 5).join(' · ')}
                    </Text>
                  )}
                </Stack>
              </Table.Td>
              <Table.Td>
                <Stack gap={0}>
                  <OpsOwner externalId={r.userId} email={r.email} />
                  {r.publisherVerified && (
                    <Text size="10px" c="green">
                      verified
                    </Text>
                  )}
                </Stack>
              </Table.Td>
              <Table.Td>
                <Stack gap={2}>
                  {r.hostnames.length === 0 ? (
                    <Text size="10px" c="dimmed">
                      no domain row
                    </Text>
                  ) : (
                    r.hostnames.map((h) => (
                      <Anchor
                        key={h}
                        href={`https://${h}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        size="xs"
                      >
                        {h}
                      </Anchor>
                    ))
                  )}
                  <Code style={{ fontSize: 9 }}>{r.projectId}</Code>
                </Stack>
              </Table.Td>
              <Table.Td>
                <Text size="xs">{r.viewCount.toLocaleString()} views</Text>
                <Text size="10px" c="dimmed">
                  {r.forkCount.toLocaleString()} forks
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" c="dimmed">
                  {fmtDate(r.isPublished ? r.publishedAt : r.unpublishedAt)}
                </Text>
              </Table.Td>
              <Table.Td>
                <Anchor
                  component="button"
                  type="button"
                  size="xs"
                  c={r.isPublished ? 'red' : 'blue'}
                  onClick={() => {
                    setError(null);
                    setTarget(r);
                  }}
                >
                  {r.isPublished ? 'Take down' : 'Restore'}
                </Anchor>
              </Table.Td>
            </Table.Tr>
          ))}
        </OpsTable>
      </OpsCard>

      <Group>
        <Text size="xs" c="dimmed">
          Every takedown and restore records the actor, timestamp, before/after snapshot and reason
          in the audit log — that record, not the button, is the safe-harbour evidence.
        </Text>
      </Group>

      <ReasonDialog
        opened={!!target}
        onClose={() => setTarget(null)}
        busy={busy}
        error={error}
        danger={!!target?.isPublished}
        confirmWord={target?.isPublished ? 'TAKEDOWN' : undefined}
        title={target?.isPublished ? 'Take down published site' : 'Restore published site'}
        confirmLabel={target?.isPublished ? 'Take it down' : 'Restore it'}
        description={
          target ? (
            target.isPublished ? (
              <>
                <strong>{target.title}</strong> by {target.email ?? 'unknown publisher'} goes dark
                immediately at {target.hostnames.join(', ') || 'its published URL'}. The publisher
                is not notified by this action — tell them separately.
              </>
            ) : (
              <>
                <strong>{target.title}</strong> becomes publicly reachable again at{' '}
                {target.hostnames.join(', ') || 'its published URL'}.
              </>
            )
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
