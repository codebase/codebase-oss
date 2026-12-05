'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Badge,
  Box,
  Button,
  Card,
  Group,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { AdminDrawer } from './AdminDrawer';
import { notifications } from '@mantine/notifications';
import { IconBolt, IconEdit } from '@tabler/icons-react';

// Must match the seeded plan ids in convex/plans.ts — the seed is "teams", not "team".
const PLAN_ORDER = ['free', 'starter', 'builder', 'pro', 'teams', 'enterprise'];

type Levers = {
  activeProjectCapByPlan: Record<string, number>;
  circuitBreakerByModel: Record<string, { state: string; since: number; reason?: string }>;
  defaultModelAccessAllowed: boolean;
  abuseRules: Record<string, boolean>;
  updatedAt: number | null;
  updatedBy: string | null;
};

// Mirror of admin.levers.DEFAULT_LEVERS so the UI can render the panel
// before any operator has signed in. The live query overrides once auth
// completes.
const FALLBACK_LEVERS: Levers = {
  activeProjectCapByPlan: {
    free: 1, starter: -1, builder: 25, pro: -1, teams: -1, enterprise: -1,
  },
  circuitBreakerByModel: {},
  defaultModelAccessAllowed: true,
  abuseRules: { marginBleed: true, cooldownBust: true, rapidCreate: true },
  updatedAt: null,
  updatedBy: null,
};

export function AdminLevers() {
  const externalId = useAdminCallerId();

  const leversQuery = useQuery(
    api.admin.levers.getGlobal,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as Levers | undefined;
  // Render the defaults when the query is skipped (not signed in) so the
  // panel isn't a dead "Loading…" placeholder.
  const levers: Levers = leversQuery ?? FALLBACK_LEVERS;
  const usingDefaults = leversQuery === undefined;
  const modelAccess = useQuery(
    api.admin.levers.listModelAccess,
    externalId ? { callerExternalId: externalId } : 'skip',
  );

  const updateGlobal = useMutation(api.admin.levers.updateGlobal);
  const setCircuitBreaker = useMutation(api.admin.levers.setCircuitBreaker);
  const updateModelAccess = useMutation(api.admin.levers.updateModelAccess);

  const [editing, setEditing] = useState<
    | { kind: 'cap'; plan: string; value: number }
    | { kind: 'breaker'; modelId: string; state: string }
    | { kind: 'access'; planId: string; modelId: string; allowed: boolean }
    | null
  >(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [newBreakerModel, setNewBreakerModel] = useState('');
  const [newAccessPlan, setNewAccessPlan] = useState('free');
  const [newAccessModel, setNewAccessModel] = useState('');
  const [newAccessAllowed, setNewAccessAllowed] = useState(false);

  useEffect(() => {
    setReason('');
  }, [editing]);

  const save = async () => {
    if (!editing || !externalId) return;
    if (!reason.trim()) {
      notifications.show({ color: 'red', title: 'Reason required', message: 'Explain why.' });
      return;
    }
    setSaving(true);
    try {
      if (editing.kind === 'cap') {
        await updateGlobal({
          callerExternalId: externalId,
          patch: {
            activeProjectCapByPlan: {
              ...(levers?.activeProjectCapByPlan ?? {}),
              [editing.plan]: editing.value,
            },
          },
          reason: reason.trim(),
        });
      } else if (editing.kind === 'breaker') {
        await setCircuitBreaker({
          callerExternalId: externalId,
          modelId: editing.modelId,
          state: editing.state,
          reason: reason.trim(),
        });
      } else if (editing.kind === 'access') {
        await updateModelAccess({
          callerExternalId: externalId,
          planId: editing.planId,
          modelId: editing.modelId,
          allowed: editing.allowed,
          reason: reason.trim(),
        });
      }
      notifications.show({ color: 'teal', title: 'Saved', message: 'Levers updated.' });
      setEditing(null);
    } catch (err) {
      notifications.show({ color: 'red', title: 'Save failed', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const saveDefaultAccess = async (allowed: boolean) => {
    if (!externalId) return;
    try {
      await updateGlobal({
        callerExternalId: externalId,
        patch: { defaultModelAccessAllowed: allowed },
        reason: `default access → ${allowed ? 'allow' : 'deny'}`,
      });
    } catch (err) {
      notifications.show({ color: 'red', title: 'Failed', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const saveAbuseRule = async (rule: string, enabled: boolean) => {
    if (!externalId) return;
    try {
      await updateGlobal({
        callerExternalId: externalId,
        patch: {
          abuseRules: {
            ...(levers?.abuseRules ?? {}),
            [rule]: enabled,
          },
        },
        reason: `abuse rule ${rule} ${enabled ? 'on' : 'off'}`,
      });
    } catch (err) {
      notifications.show({ color: 'red', title: 'Failed', message: err instanceof Error ? err.message : String(err) });
    }
  };

  const addBreaker = async () => {
    if (!externalId || !newBreakerModel.trim()) return;
    setEditing({ kind: 'breaker', modelId: newBreakerModel.trim(), state: 'open' });
    setNewBreakerModel('');
  };

  const addAccess = async () => {
    if (!externalId || !newAccessModel.trim()) return;
    setEditing({
      kind: 'access',
      planId: newAccessPlan,
      modelId: newAccessModel.trim(),
      allowed: newAccessAllowed,
    });
    setNewAccessModel('');
  };

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Operations · Levers</Title>
        <Text size="sm" c="dimmed">
          Cost-control knobs. Active-project caps, circuit breakers, and per-plan model access.
          There are no per-plan build cooldowns: credits and the three-build concurrency cap bound
          usage on every plan. Every change is audit-logged and fans out to all configured sinks.
        </Text>
      </div>

      {usingDefaults && (
        <Text size="xs" c="dimmed">
          Showing platform defaults — sign in with an operator role to edit.
        </Text>
      )}

      {levers && (
        <>
          <Card padding="md" style={cardStyle}>
            <Title order={5} mb="sm">
              Active project cap by plan (−1 = unlimited)
            </Title>
            <Table withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Plan</Table.Th>
                  <Table.Th>Cap</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {PLAN_ORDER.map((plan) => {
                  const v = levers.activeProjectCapByPlan[plan] ?? -1;
                  return (
                    <Table.Tr key={plan}>
                      <Table.Td>
                        <Badge variant="light">{plan}</Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text ff="monospace" size="sm">
                          {v === -1 ? '∞' : v}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Button
                          size="xs"
                          variant="subtle"
                          leftSection={<IconEdit size={12} />}
                          onClick={() => setEditing({ kind: 'cap', plan, value: v })}
                        >
                          Edit
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Card>

          <Card padding="md" style={cardStyle}>
            <Title order={5} mb="sm">
              Circuit breakers
            </Title>
            <Text size="xs" c="dimmed" mb="xs">
              Open = block traffic. Half = allow one probe. Closed = normal.
            </Text>
            <Table withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Model</Table.Th>
                  <Table.Th>State</Table.Th>
                  <Table.Th>Since</Table.Th>
                  <Table.Th>Reason</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {Object.keys(levers.circuitBreakerByModel).length === 0 && (
                  <Table.Tr>
                    <Table.Td colSpan={5}>
                      <Text c="dimmed" size="xs">
                        No active breakers.
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                )}
                {Object.entries(levers.circuitBreakerByModel).map(([modelId, b]) => (
                  <Table.Tr key={modelId}>
                    <Table.Td>
                      <Text ff="monospace" size="sm">
                        {modelId}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge
                        size="xs"
                        variant="light"
                        color={b.state === 'open' ? 'red' : b.state === 'half' ? 'orange' : 'teal'}
                      >
                        {b.state}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {new Date(b.since).toLocaleString()}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{b.reason ?? '—'}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Button
                        size="xs"
                        variant="subtle"
                        leftSection={<IconBolt size={12} />}
                        onClick={() => setEditing({ kind: 'breaker', modelId, state: b.state })}
                      >
                        Change
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            <Group mt="sm" gap="xs">
              <TextInput
                size="xs"
                placeholder="modelId (e.g. claude-opus-4-6)"
                value={newBreakerModel}
                onChange={(e) => setNewBreakerModel(e.currentTarget.value)}
                style={{ flex: 1 }}
              />
              <Button size="xs" onClick={addBreaker}>
                Add breaker
              </Button>
            </Group>
          </Card>

          <Card padding="md" style={cardStyle}>
            <Title order={5} mb="sm">
              Plan × model access
            </Title>
            <Group mb="xs">
              <Switch
                label="Default when no rule: allow all"
                checked={levers.defaultModelAccessAllowed}
                onChange={(e) => saveDefaultAccess(e.currentTarget.checked)}
              />
            </Group>
            <Box style={{ overflowX: 'auto' }}>
              <Table withTableBorder>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Plan</Table.Th>
                    <Table.Th>Model</Table.Th>
                    <Table.Th>Allowed</Table.Th>
                    <Table.Th>Reason</Table.Th>
                    <Table.Th />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(modelAccess ?? []).length === 0 && (
                    <Table.Tr>
                      <Table.Td colSpan={5}>
                        <Text c="dimmed" size="xs">
                          No explicit rules (all fall back to the default).
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  )}
                  {(modelAccess ?? []).map((row: any) => (
                    <Table.Tr key={row._id}>
                      <Table.Td>
                        <Badge variant="light">{row.planId}</Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text ff="monospace" size="sm">
                          {row.modelId}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge variant="light" color={row.allowed ? 'teal' : 'red'}>
                          {row.allowed ? 'allow' : 'deny'}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {row.reason ?? '—'}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Button
                          size="xs"
                          variant="subtle"
                          onClick={() =>
                            setEditing({
                              kind: 'access',
                              planId: row.planId,
                              modelId: row.modelId,
                              allowed: !row.allowed,
                            })
                          }
                        >
                          Toggle
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Box>
            <Group mt="sm" gap="xs">
              <Select
                size="xs"
                data={PLAN_ORDER}
                value={newAccessPlan}
                onChange={(v) => setNewAccessPlan(v ?? 'free')}
                style={{ width: 130 }}
              />
              <TextInput
                size="xs"
                placeholder="modelId"
                value={newAccessModel}
                onChange={(e) => setNewAccessModel(e.currentTarget.value)}
                style={{ flex: 1 }}
              />
              <Switch
                checked={newAccessAllowed}
                onChange={(e) => setNewAccessAllowed(e.currentTarget.checked)}
                label={newAccessAllowed ? 'allow' : 'deny'}
              />
              <Button size="xs" onClick={addAccess}>
                Add rule
              </Button>
            </Group>
          </Card>

          <Card padding="md" style={cardStyle}>
            <Title order={5} mb="sm">
              Abuse auto-sweep rules
            </Title>
            <Group>
              {Object.entries(levers.abuseRules).map(([rule, on]) => (
                <Switch
                  key={rule}
                  label={rule}
                  checked={!!on}
                  onChange={(e) => saveAbuseRule(rule, e.currentTarget.checked)}
                />
              ))}
            </Group>
          </Card>
        </>
      )}

      <AdminDrawer
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing ? editorTitle(editing) : ''}
      >
        {editing && (
          <Stack gap="sm">
            {editing.kind === 'cap' && (
              <NumberInput
                label="Max active projects (−1 = unlimited)"
                value={editing.value}
                onChange={(v) =>
                  setEditing({ ...editing, value: typeof v === 'number' ? v : Number(v) })
                }
                min={-1}
                max={10_000}
              />
            )}
            {editing.kind === 'breaker' && (
              <Select
                label="State"
                value={editing.state}
                onChange={(v) => setEditing({ ...editing, state: v ?? 'open' })}
                data={['open', 'half', 'closed']}
              />
            )}
            {editing.kind === 'access' && (
              <Switch
                label={editing.allowed ? 'Allowed' : 'Denied'}
                checked={editing.allowed}
                onChange={(e) => setEditing({ ...editing, allowed: e.currentTarget.checked })}
              />
            )}
            <TextInput
              label="Reason (audit-logged)"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              required
            />
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button loading={saving} onClick={save} disabled={!externalId || !reason.trim()}>
                Save
              </Button>
            </Group>
          </Stack>
        )}
      </AdminDrawer>
    </Stack>
  );
}

function editorTitle(e: {
  kind: string;
  plan?: string;
  modelId?: string;
  planId?: string;
}): string {
  if (e.kind === 'cap') return `Active-project cap · ${e.plan}`;
  if (e.kind === 'breaker') return `Circuit breaker · ${e.modelId}`;
  if (e.kind === 'access') return `Access · ${e.planId} × ${e.modelId}`;
  return 'Edit lever';
}

const cardStyle: React.CSSProperties = {
  backgroundColor: 'rgba(255,255,255,0.03)',
  border: '1px solid rgba(255,255,255,0.06)',
};
