'use client';

import { useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Anchor, Code, Group, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { switchStyles, textInputStyles } from '../../_theme/formStyles';
import {
  OpsBadge,
  OpsCard,
  OpsOwner,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  ReasonDialog,
  fmtAge,
  fmtDate,
  searchEmptyMessage,
} from '../../components/AdminOps';
import { keyState } from '../../components/AdminAccess.helpers';
import { useAdminFlag, useAdminText } from '../../components/useAdminViewState';

type Row = {
  _id: string;
  userId: string;
  email: string | null;
  name: string;
  prefix: string;
  scopes: string[];
  environment: 'live' | 'test';
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
};

export function ApiKeysTab({ externalId }: { externalId: string | null }) {
  const [includeRevoked, setIncludeRevoked] = useAdminFlag('revoked');
  const [search, setSearch] = useAdminText('q');
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Debounced so each keystroke does not fire a 2,000-row scan.
  const [debouncedSearch] = useDebouncedValue(search.trim(), 250);

  const data = useQuery(
    api.admin.access.apiKeys,
    externalId
      ? {
          callerExternalId: externalId,
          includeRevoked,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        }
      : 'skip',
  ) as
    | {
        stats: { active: number; stale: number; expiringSoon: number };
        rows: Row[];
        truncated: boolean;
        searched: boolean;
        searchScanned: number;
        searchBound: number;
      }
    | undefined;

  const revoke = useMutation(api.admin.access.revokeApiKey);

  const rows = data?.rows ?? [];

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await revoke({
        callerExternalId: externalId,
        keyId: target._id as Id<'apiKeys'>,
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
        <OpsStat label="Active keys" value={data?.stats.active} tone="info" />
        <OpsStat
          label="Unused 90d+"
          value={data?.stats.stale}
          tone={(data?.stats.stale ?? 0) > 0 ? 'warning' : 'positive'}
          sublabel="candidates for cleanup"
        />
        <OpsStat
          label="Expiring < 7d"
          value={data?.stats.expiringSoon}
          tone={(data?.stats.expiringSoon ?? 0) > 0 ? 'warning' : 'neutral'}
        />
      </OpsStatStrip>

      <OpsCard
        title="Personal API keys"
        subtitle="The key hash is never returned here — the prefix is what identifies a key in logs, and it is all an operator needs to kill the right one."
        right={
          <Group gap="sm" wrap="nowrap">
            <TextInput
              size="xs"
              w={220}
              placeholder="Filter name, prefix, owner"
              leftSection={<IconSearch size={13} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              styles={textInputStyles}
            />
            <Switch
              size="xs"
              label="Show revoked"
              checked={includeRevoked}
              onChange={(e) => setIncludeRevoked(e.currentTarget.checked)}
              styles={switchStyles}
            />
          </Group>
        }
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          truncated={data?.truncated && !data.searched}
          empty={
            data?.searched
              ? searchEmptyMessage({
                  noun: 'keys',
                  term: debouncedSearch,
                  scanned: data.searchScanned,
                  bound: data.searchBound,
                })
              : 'No API keys issued.'
          }
          head={
            <Table.Tr>
              <Table.Th>State</Table.Th>
              <Table.Th>Key</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Scopes</Table.Th>
              <Table.Th>Last used</Table.Th>
              <Table.Th>Expires</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {rows.map((r) => {
            const state = keyState(r);
            return (
              <Table.Tr key={r._id}>
                <Table.Td>
                  <OpsBadge tone={state.tone}>{state.label}</OpsBadge>
                </Table.Td>
                <Table.Td>
                  <Stack gap={0}>
                    <Text size="xs" fw={600}>
                      {r.name}
                    </Text>
                    <Group gap={4} wrap="nowrap">
                      <Code style={{ fontSize: 10 }}>{r.prefix}…</Code>
                      <OpsBadge tone={r.environment === 'live' ? 'warning' : 'neutral'}>
                        {r.environment}
                      </OpsBadge>
                    </Group>
                  </Stack>
                </Table.Td>
                <Table.Td>
                  <OpsOwner externalId={r.userId} email={r.email} />
                </Table.Td>
                <Table.Td style={{ maxWidth: 200 }}>
                  <Text size="10px" c="dimmed">
                    {r.scopes.length > 0 ? r.scopes.join(', ') : 'no scopes'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {r.lastUsedAt ? `${fmtAge(r.lastUsedAt)} ago` : 'never'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {r.expiresAt ? fmtDate(r.expiresAt) : 'no expiry'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {!r.revokedAt && (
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
                      Revoke
                    </Anchor>
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </OpsTable>
      </OpsCard>

      <ReasonDialog
        opened={!!target}
        onClose={() => setTarget(null)}
        busy={busy}
        error={error}
        danger
        title="Revoke API key"
        confirmLabel="Revoke the key"
        description={
          target ? (
            <>
              Key <Code>{target.prefix}…</Code> ({target.name}) belonging to{' '}
              <strong>{target.email ?? target.userId}</strong> stops working immediately. Anything
              the owner has automated with it breaks — revoke on a real signal, and tell them.
            </>
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
