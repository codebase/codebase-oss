'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { Alert, Anchor, Code, Stack, Table, Tabs, Text } from '@mantine/core';
import { IconLock, IconShieldCheck } from '@tabler/icons-react';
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
  fmtAge,
  fmtDate,
} from './AdminOps';
import { useAdminParam } from './useAdminViewState';
import {
  auditActionTone,
  credentialTone,
  projectSecretTone,
} from './AdminSecrets.helpers';

type VaultRow = {
  _id: string;
  userId: string;
  email: string | null;
  integrationSlug: string;
  credentialType: string;
  label: string;
  scope: string;
  projectCount: number;
  keyVersion: number;
  expiresAt: number | null;
  lastRotatedAt: number;
  lastAccessedAt: number;
  accessCount: number;
  createdAt: number;
};

const TABS = ['vault', 'project', 'audit'] as const;

export function AdminSecrets() {
  const externalId = useAdminCallerId();
  const [tab, setTab] = useAdminParam('tab', 'vault', TABS);
  const args = externalId ? { callerExternalId: externalId } : 'skip';

  const [target, setTarget] = useState<VaultRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vault = useQuery(api.admin.secrets.vault, args) as
    | {
        stats: {
          total: number;
          expiringSoon: number;
          expired: number;
          staleRotation: number;
          accessed24h: number;
        };
        staleRotationDays: number;
        rows: VaultRow[];
        truncated: boolean;
      }
    | undefined;

  const projectSecrets = useQuery(api.admin.secrets.projectSecrets, args) as
    | {
        projects: Array<{
          projectId: string;
          email: string | null;
          userId: string;
          count: number;
          production: number;
          lastUpdatedAt: number;
        }>;
        rows: Array<{
          _id: string;
          projectId: string;
          keyName: string;
          fingerprint: string;
          hint: string | null;
          scope: string;
          email: string | null;
          updatedAt: number;
          lastUsedAt: number | null;
        }>;
        truncated: boolean;
      }
    | undefined;

  const audit = useQuery(api.admin.secrets.credentialAudit, args) as
    | {
        rows: Array<{
          _id: string;
          email: string | null;
          userId: string;
          credentialId: string;
          action: string;
          projectId: string | null;
          reason: string | null;
          timestamp: number;
        }>;
        truncated: boolean;
      }
    | undefined;

  const revoke = useMutation(api.admin.secrets.revokeCredential);

  const onConfirm = async (reason: string) => {
    if (!target || !externalId) return;
    setBusy(true);
    setError(null);
    try {
      await revoke({
        callerExternalId: externalId,
        credentialId: target._id as Id<'credentialVault'>,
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
        title="Secrets"
        description="Hygiene and access history for the two customer-secret stores. Rotation age, expiry and access counts — never values."
      />

      <OpsGate signedIn={!!externalId} loading={!!externalId && vault === undefined} />

      <Alert color="blue" variant="light" icon={<IconLock size={18} />}>
        <Text size="sm">
          Secret values cannot be retrieved from this panel, by construction. Convex stores only
          ciphertext; the keys live in the backend service layer. If a customer needs a value
          recovered, the answer is a rotation, not a decrypt — an admin panel that could read
          customer secrets would be a more attractive target than the store it reads from.
        </Text>
      </Alert>

      {vault && (
        <OpsStatStrip cols={5}>
          <OpsStat label="Credentials" value={vault.stats.total} tone="neutral" />
          <OpsStat
            label="Expired"
            value={vault.stats.expired}
            tone={vault.stats.expired > 0 ? 'danger' : 'positive'}
          />
          <OpsStat
            label="Expiring 30d"
            value={vault.stats.expiringSoon}
            tone={vault.stats.expiringSoon > 0 ? 'warning' : 'positive'}
          />
          <OpsStat
            label={`Unrotated ${vault.staleRotationDays}d+`}
            value={vault.stats.staleRotation}
            tone={vault.stats.staleRotation > 0 ? 'warning' : 'positive'}
          />
          <OpsStat label="Accessed 24h" value={vault.stats.accessed24h} tone="info" />
        </OpsStatStrip>
      )}

      <Tabs value={tab} onChange={(v) => setTab((v ?? 'vault') as (typeof TABS)[number])} keepMounted={false}>
        <Tabs.List>
          <Tabs.Tab value="vault" leftSection={<IconLock size={14} />}>
            Credential vault
          </Tabs.Tab>
          <Tabs.Tab value="project" leftSection={<IconShieldCheck size={14} />}>
            Project secrets
          </Tabs.Tab>
          <Tabs.Tab value="audit">Access log</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="vault" pt="md">
          <OpsCard
            title="Integration credentials"
            subtitle="Revoking deletes the row, which destroys the only copy of that ciphertext — founder-only for that reason."
          >
            <OpsTable
              loading={!!externalId && vault === undefined}
              truncated={vault?.truncated}
              empty="No credentials stored."
              head={
                <Table.Tr>
                  <Table.Th>Health</Table.Th>
                  <Table.Th>Credential</Table.Th>
                  <Table.Th>Owner</Table.Th>
                  <Table.Th>Scope</Table.Th>
                  <Table.Th>Rotated</Table.Th>
                  <Table.Th>Use</Table.Th>
                  <Table.Th />
                </Table.Tr>
              }
            >
              {(vault?.rows ?? []).map((r) => {
                const health = credentialTone(r);
                return (
                  <Table.Tr key={r._id}>
                    <Table.Td>
                      <OpsBadge tone={health.tone}>{health.label}</OpsBadge>
                    </Table.Td>
                    <Table.Td>
                      <Stack gap={0}>
                        <Text size="xs" fw={600}>
                          {r.label}
                        </Text>
                        <Text size="10px" c="dimmed">
                          {r.integrationSlug} · {r.credentialType} · key v{r.keyVersion}
                        </Text>
                      </Stack>
                    </Table.Td>
                    <Table.Td>
                      <OpsOwner externalId={r.userId} email={r.email} />
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.scope}</Text>
                      {r.projectCount > 0 && (
                        <Text size="10px" c="dimmed">
                          {r.projectCount} project{r.projectCount === 1 ? '' : 's'}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {fmtAge(r.lastRotatedAt)} ago
                      </Text>
                      {r.expiresAt && (
                        <Text size="10px" c="dimmed">
                          expires {fmtDate(r.expiresAt)}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{r.accessCount.toLocaleString()}×</Text>
                      <Text size="10px" c="dimmed">
                        last {fmtAge(r.lastAccessedAt)} ago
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
                        Revoke
                      </Anchor>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </OpsTable>
          </OpsCard>
        </Tabs.Panel>

        <Tabs.Panel value="project" pt="md">
          <Stack gap="md">
            <OpsCard
              title="Projects holding secrets"
              subtitle="Production-scoped values are the ones whose exposure reaches real users."
            >
              <OpsTable
                loading={!!externalId && projectSecrets === undefined}
                truncated={projectSecrets?.truncated}
                empty="No project secrets stored."
                head={
                  <Table.Tr>
                    <Table.Th>Project</Table.Th>
                    <Table.Th>Owner</Table.Th>
                    <Table.Th>Secrets</Table.Th>
                    <Table.Th>Production-scoped</Table.Th>
                    <Table.Th>Last change</Table.Th>
                  </Table.Tr>
                }
              >
                {(projectSecrets?.projects ?? []).map((p) => (
                  <Table.Tr key={p.projectId}>
                    <Table.Td>
                      <Code style={{ fontSize: 10 }}>{p.projectId}</Code>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{p.email ?? <Code>{p.userId}</Code>}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {p.count}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <OpsBadge tone={projectSecretTone(p.production)}>{p.production}</OpsBadge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {fmtDate(p.lastUpdatedAt)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </OpsTable>
            </OpsCard>

            <OpsCard
              title="Env keys"
              subtitle="Fingerprints only — the schema defines them as display-only and non-reversible."
            >
              <OpsTable
                loading={!!externalId && projectSecrets === undefined}
                truncated={projectSecrets?.truncated}
                empty="No project secrets stored."
                head={
                  <Table.Tr>
                    <Table.Th>Key</Table.Th>
                    <Table.Th>Fingerprint</Table.Th>
                    <Table.Th>Scope</Table.Th>
                    <Table.Th>Project</Table.Th>
                    <Table.Th>Updated</Table.Th>
                  </Table.Tr>
                }
              >
                {(projectSecrets?.rows ?? []).map((r) => (
                  <Table.Tr key={r._id}>
                    <Table.Td>
                      <Text size="xs" fw={600} style={{ fontFamily: 'monospace' }}>
                        {r.keyName}
                      </Text>
                      {r.hint && (
                        <Text size="10px" c="dimmed">
                          {r.hint}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Code style={{ fontSize: 10 }}>{r.fingerprint}</Code>
                    </Table.Td>
                    <Table.Td>
                      <OpsBadge tone={r.scope === 'preview' ? 'neutral' : 'warning'}>
                        {r.scope}
                      </OpsBadge>
                    </Table.Td>
                    <Table.Td>
                      <Code style={{ fontSize: 9 }}>{r.projectId}</Code>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {fmtDate(r.updatedAt)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </OpsTable>
            </OpsCard>
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="audit" pt="md">
          <OpsCard
            title="Credential access log"
            subtitle="Written by the vault itself on every create, access, rotation and revocation."
          >
            <OpsTable
              loading={!!externalId && audit === undefined}
              truncated={audit?.truncated}
              empty="No credential activity recorded."
              head={
                <Table.Tr>
                  <Table.Th>Action</Table.Th>
                  <Table.Th>Owner</Table.Th>
                  <Table.Th>Credential</Table.Th>
                  <Table.Th>Context</Table.Th>
                  <Table.Th>When</Table.Th>
                </Table.Tr>
              }
            >
              {(audit?.rows ?? []).map((r) => (
                <Table.Tr key={r._id}>
                  <Table.Td>
                    <OpsBadge tone={auditActionTone(r.action)}>{r.action}</OpsBadge>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs">{r.email ?? <Code>{r.userId}</Code>}</Text>
                  </Table.Td>
                  <Table.Td>
                    <Code style={{ fontSize: 9 }}>{r.credentialId}</Code>
                  </Table.Td>
                  <Table.Td style={{ maxWidth: 300 }}>
                    <Text size="10px" c="dimmed">
                      {r.projectId ? `project ${r.projectId}` : ''}
                      {r.projectId && r.reason ? ' · ' : ''}
                      {r.reason ?? ''}
                      {!r.projectId && !r.reason ? '—' : ''}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed">
                      {fmtDate(r.timestamp)}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </OpsTable>
          </OpsCard>
        </Tabs.Panel>
      </Tabs>

      <ReasonDialog
        opened={!!target}
        onClose={() => setTarget(null)}
        busy={busy}
        error={error}
        danger
        confirmWord="DESTROY"
        title="Revoke stored credential"
        confirmLabel="Revoke and destroy"
        description={
          target ? (
            <>
              Deletes <strong>{target.label}</strong> ({target.integrationSlug}) belonging to{' '}
              {target.email ?? target.userId}. This destroys the only copy of that ciphertext — the
              value is unrecoverable afterwards, and anything the owner has connected through it
              breaks until they re-enter it.
            </>
          ) : null
        }
        onConfirm={onConfirm}
      />
    </Stack>
  );
}
