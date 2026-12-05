'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Anchor, Code, Stack, Switch, Table, Text } from '@mantine/core';
import { switchStyles } from '../../_theme/formStyles';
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
import { shareTokenState } from '../../components/AdminAccess.helpers';
import { useAdminFlag } from '../../components/useAdminViewState';

type Row = {
  _id: string;
  workspaceId: string;
  sessionId: string;
  createdBy: string;
  email: string | null;
  role: 'editor' | 'suggest' | 'viewer';
  label: string | null;
  expiresAt: number | null;
  revokedAt: number | null;
  expired: boolean;
};

export function ShareLinksTab({ externalId }: { externalId: string | null }) {
  const [includeRevoked, setIncludeRevoked] = useAdminFlag('revoked');
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = useQuery(
    api.admin.access.shareTokens,
    externalId ? { callerExternalId: externalId, includeRevoked } : 'skip',
  ) as
    | {
        stats: { active: number; neverExpires: number; editors: number };
        rows: Row[];
        truncated: boolean;
      }
    | undefined;

  const revoke = useMutation(api.admin.access.revokeShareToken);

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await revoke({
        callerExternalId: externalId,
        tokenId: target._id as Id<'shareTokens'>,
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
        <OpsStat label="Active links" value={data?.stats.active} tone="info" />
        <OpsStat
          label="Never expire"
          value={data?.stats.neverExpires}
          tone={(data?.stats.neverExpires ?? 0) > 0 ? 'warning' : 'positive'}
          sublabel="permanent grant in a URL"
        />
        <OpsStat
          label="Editor-role links"
          value={data?.stats.editors}
          tone={(data?.stats.editors ?? 0) > 0 ? 'warning' : 'neutral'}
          sublabel="write access, not read-only"
        />
      </OpsStatStrip>

      <OpsCard
        title="Workspace share links"
        subtitle="Anyone holding the URL gets the listed role. The token hash is not shown — a panel that could display it would be a better target than the token store."
        right={
          <Switch
            size="xs"
            label="Show revoked"
            checked={includeRevoked}
            onChange={(e) => setIncludeRevoked(e.currentTarget.checked)}
            styles={switchStyles}
          />
        }
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          truncated={data?.truncated}
          empty="No share links issued."
          head={
            <Table.Tr>
              <Table.Th>State</Table.Th>
              <Table.Th>Role</Table.Th>
              <Table.Th>Label</Table.Th>
              <Table.Th>Workspace</Table.Th>
              <Table.Th>Created by</Table.Th>
              <Table.Th>Expires</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {(data?.rows ?? []).map((r) => {
            const state = shareTokenState(r);
            return (
              <Table.Tr key={r._id}>
                <Table.Td>
                  <OpsBadge tone={state.tone}>{state.label}</OpsBadge>
                </Table.Td>
                <Table.Td>
                  <OpsBadge tone={r.role === 'editor' ? 'warning' : 'neutral'}>{r.role}</OpsBadge>
                </Table.Td>
                <Table.Td>
                  <Text size="xs">{r.label ?? '—'}</Text>
                </Table.Td>
                <Table.Td>
                  <Stack gap={0}>
                    <Code style={{ fontSize: 10 }}>{r.workspaceId}</Code>
                    <Text size="10px" c="dimmed">
                      session {r.sessionId}
                    </Text>
                  </Stack>
                </Table.Td>
                <Table.Td>
                  <OpsOwner externalId={r.createdBy} email={r.email} />
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c={r.expiresAt ? 'dimmed' : 'yellow'}>
                    {r.expiresAt ? fmtDate(r.expiresAt) : 'never'}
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
        title="Revoke share link"
        confirmLabel="Revoke the link"
        description={
          target ? (
            <>
              The <strong>{target.role}</strong> link to workspace <Code>{target.workspaceId}</Code>{' '}
              created by {target.email ?? target.createdBy} stops working immediately. Anyone
              currently using it loses access mid-session.
            </>
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
