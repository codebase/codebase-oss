'use client';

import { useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Anchor, Code, Stack, Table, Text, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { textInputStyles } from '../../_theme/formStyles';
import {
  OpsCard,
  OpsOwner,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  ReasonDialog,
  fmtDate,
  searchEmptyMessage,
} from '../../components/AdminOps';
import { useAdminText } from '../../components/useAdminViewState';

type Row = {
  _id: string;
  userId: string;
  email: string | null;
  title: string;
  excerpt: string;
  contentLength: number;
  tags: string[];
  usageCount: number;
  updatedAt: number;
};

export function PromptsTab({ externalId }: { externalId: string | null }) {
  const [search, setSearch] = useAdminText('q');
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [debouncedSearch] = useDebouncedValue(search.trim(), 250);

  const data = useQuery(
    api.admin.moderation.publicPrompts,
    externalId
      ? {
          callerExternalId: externalId,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        }
      : 'skip',
  ) as
    | {
        rows: Row[];
        truncated: boolean;
        searched: boolean;
        searchScanned: number;
        searchBound: number;
      }
    | undefined;

  const unshare = useMutation(api.admin.moderation.unshare);

  // Filtering happens in Convex over the full prompt body, not client-side
  // over one page — a moderation search that misses the offending prompt
  // because it was on page two is worse than no search.
  const rows = data?.rows ?? [];

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await unshare({
        callerExternalId: externalId,
        promptId: target._id as Id<'prompts'>,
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
      <OpsStatStrip cols={3}>
        <OpsStat
          label="Public prompts"
          value={data?.rows.length}
          tone="info"
          sublabel={data?.truncated ? 'first page only' : 'all rows'}
        />
        <OpsStat
          label="Matching filter"
          value={data?.searched ? rows.length : null}
          tone="neutral"
          sublabel={
            data?.searched ? `of ${data.searchScanned.toLocaleString()} searched` : 'no filter'
          }
        />
        <OpsStat
          label="Total uses"
          value={(data?.rows ?? []).reduce((n, r) => n + r.usageCount, 0)}
          tone="neutral"
        />
      </OpsStatStrip>

      <OpsCard
        title="Public prompt library"
        subtitle="Unsharing flips the prompt to private and removes its rows from the tag side-index, so it stops being discoverable by tag as well as by list."
        right={
          <TextInput
            size="xs"
            w={240}
            placeholder="Filter title, body, tag, author"
            leftSection={<IconSearch size={13} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            styles={textInputStyles}
          />
        }
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          truncated={data?.truncated && !data.searched}
          empty={
            data?.searched
              ? searchEmptyMessage({
                  noun: 'prompts',
                  term: debouncedSearch,
                  scanned: data.searchScanned,
                  bound: data.searchBound,
                })
              : 'No public prompts.'
          }
          head={
            <Table.Tr>
              <Table.Th>Prompt</Table.Th>
              <Table.Th>Author</Table.Th>
              <Table.Th>Tags</Table.Th>
              <Table.Th>Uses</Table.Th>
              <Table.Th>Updated</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {rows.map((r) => (
            <Table.Tr key={r._id}>
              <Table.Td style={{ maxWidth: 420 }}>
                <Stack gap={2}>
                  <Text size="xs" fw={600}>
                    {r.title}
                  </Text>
                  <Code block style={{ fontSize: 10, maxHeight: 80, overflow: 'auto', margin: 0 }}>
                    {r.excerpt}
                    {r.contentLength > r.excerpt.length ? '…' : ''}
                  </Code>
                  <Text size="10px" c="dimmed">
                    {r.contentLength.toLocaleString()} chars
                  </Text>
                </Stack>
              </Table.Td>
              <Table.Td>
                <OpsOwner externalId={r.userId} email={r.email} />
              </Table.Td>
              <Table.Td>
                <Text size="10px" c="dimmed">
                  {r.tags.length > 0 ? r.tags.slice(0, 6).join(' · ') : '—'}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs">{r.usageCount.toLocaleString()}</Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" c="dimmed">
                  {fmtDate(r.updatedAt)}
                </Text>
              </Table.Td>
              <Table.Td>
                <Anchor
                  component="button"
                  type="button"
                  size="xs"
                  c="red"
                  onClick={() => {
                    setError(null);
                    setTarget(r);
                  }}
                >
                  Unshare
                </Anchor>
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
        danger
        title="Unshare public prompt"
        confirmLabel="Make it private"
        description={
          target ? (
            <>
              <strong>{target.title}</strong> by {target.email ?? 'unknown author'} becomes private.
              The author keeps the prompt in their own library — this removes it from the public
              catalogue and from tag browsing, it does not delete their work.
            </>
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
