'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { Alert, Anchor, Code, Stack, Table, Text } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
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
  clientId: string;
  name: string;
  scopes: string[];
  redirectUris: string[];
  wildcardRedirect: boolean;
  createdAt: number;
  activeTokens: number;
  totalTokens: number;
  distinctUsers: number;
};

export function OauthClientsTab({ externalId }: { externalId: string | null }) {
  const [target, setTarget] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = useQuery(
    api.admin.access.oauthClients,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as { rows: Row[]; misconfigured: number } | undefined;

  const revokeAll = useMutation(api.admin.access.revokeOauthClientTokens);

  const rows = data?.rows ?? [];

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await revokeAll({
        callerExternalId: externalId,
        clientId: target.clientId,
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
      <OpsStatStrip cols={4}>
        <OpsStat label="Clients" value={rows.length} tone="info" />
        <OpsStat
          label="Wildcard redirects"
          value={data?.misconfigured}
          tone={(data?.misconfigured ?? 0) > 0 ? 'danger' : 'positive'}
          sublabel="open-redirect risk"
        />
        <OpsStat
          label="Live tokens"
          value={rows.reduce((n, r) => n + r.activeTokens, 0)}
          tone="neutral"
        />
        <OpsStat
          label="Users connected"
          value={rows.reduce((n, r) => n + r.distinctUsers, 0)}
          tone="neutral"
        />
      </OpsStatStrip>

      {(data?.misconfigured ?? 0) > 0 && (
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={18} />}>
          <Text size="sm">
            A redirect URI containing <Code>*</Code> — or an empty one — matches origins you do not
            control, which turns the authorization code flow into an open redirect. Fix the client
            registration; revoking its tokens only buys time.
          </Text>
        </Alert>
      )}

      <OpsCard
        title="OAuth clients"
        subtitle="Third-party and first-party integrations that hold tokens on behalf of users. Bulk revoke is founder-only because it signs out every user of that integration at once."
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          empty="No OAuth clients registered."
          head={
            <Table.Tr>
              <Table.Th>Client</Table.Th>
              <Table.Th>Scopes</Table.Th>
              <Table.Th>Redirect URIs</Table.Th>
              <Table.Th>Reach</Table.Th>
              <Table.Th>Registered</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {rows.map((r) => (
            <Table.Tr key={r._id}>
              <Table.Td>
                <Stack gap={0}>
                  <Text size="xs" fw={600}>
                    {r.name}
                  </Text>
                  <Code style={{ fontSize: 10 }}>{r.clientId}</Code>
                </Stack>
              </Table.Td>
              <Table.Td style={{ maxWidth: 180 }}>
                <Text size="10px" c="dimmed">
                  {r.scopes.length > 0 ? r.scopes.join(', ') : 'none'}
                </Text>
              </Table.Td>
              <Table.Td style={{ maxWidth: 280 }}>
                <Stack gap={2}>
                  {r.redirectUris.map((u) => (
                    <Text
                      key={u}
                      size="10px"
                      c={u.includes('*') || !u.trim() ? 'red' : 'dimmed'}
                      style={{ wordBreak: 'break-all' }}
                    >
                      {u || '(empty)'}
                    </Text>
                  ))}
                  {r.wildcardRedirect && <OpsBadge tone="danger">wildcard</OpsBadge>}
                </Stack>
              </Table.Td>
              <Table.Td>
                <Text size="xs" fw={600}>
                  {r.activeTokens.toLocaleString()} live
                </Text>
                <Text size="10px" c="dimmed">
                  {r.distinctUsers.toLocaleString()} users · {r.totalTokens.toLocaleString()} issued
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" c="dimmed">
                  {fmtDate(r.createdAt)}
                </Text>
              </Table.Td>
              <Table.Td>
                {r.activeTokens > 0 && (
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
                    Revoke all tokens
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
        danger
        confirmWord="REVOKE"
        title="Revoke every token for this client"
        confirmLabel="Revoke all tokens"
        description={
          target ? (
            <>
              This signs out <strong>{target.distinctUsers}</strong> user
              {target.distinctUsers === 1 ? '' : 's'} of <strong>{target.name}</strong> by marking
              its {target.activeTokens} live token{target.activeTokens === 1 ? '' : 's'} revoked.
              They will have to reconnect the integration. Tokens are flagged, not deleted, so the
              record of what was cut off survives.
            </>
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
