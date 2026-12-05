'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Badge,
  Box,
  Button,
  Card,
  Drawer,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconClock, IconHistory, IconRefresh, IconShieldCheck, IconShieldX } from '@tabler/icons-react';
import { AdminStatCard as StatCard } from './AdminStatCard';

function RuleRow({ name, desc }: { name: string; desc: string }) {
  return (
    <Group gap={8} wrap="nowrap" align="flex-start">
      <Badge size="xs" variant="light">
        {name}
      </Badge>
      <Text size="11px" c="dimmed">
        {desc}
      </Text>
    </Group>
  );
}

type Flag = {
  _id: string;
  userId: string;
  source: string;
  severity: string;
  summary: string;
  status: string;
  createdAt: number;
};

function severityColor(s: string): string {
  if (s === 'critical') return 'red';
  if (s === 'warn') return 'orange';
  return 'blue';
}

function statusColor(s: string): string {
  if (s === 'open') return 'orange';
  if (s === 'acknowledged') return 'blue';
  if (s === 'actioned') return 'teal';
  if (s === 'dismissed') return 'gray';
  return 'gray';
}

export function AdminAbuse() {
  const externalId = useAdminCallerId();

  const [status, setStatus] = useState<string | null>('open');
  const [openFlagId, setOpenFlagId] = useState<string | null>(null);
  const [newStatus, setNewStatus] = useState<string | null>('acknowledged');
  const [note, setNote] = useState('');

  const flags = useQuery(
    api.admin.abuse.list,
    externalId ? { callerExternalId: externalId, status: status ?? undefined, limit: 200 } : 'skip',
  ) as Flag[] | undefined;

  const summary = useQuery(
    api.admin.abuse.summary,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as
    | {
        counts: { open: number; acknowledged: number; actioned: number; dismissed: number };
        bySeverity: Record<string, number>;
        bySource: Record<string, number>;
        lastSweepAt: number | null;
        lastSweepActor: string | null;
      }
    | undefined;

  const detail = useQuery(
    api.admin.abuse.detail,
    openFlagId && externalId ? { callerExternalId: externalId, flagId: openFlagId as any } : 'skip',
  );

  const runSweep = useMutation(api.admin.abuse.runSweep);
  const resolve = useMutation(api.admin.abuse.resolve);

  const [sweeping, setSweeping] = useState(false);
  const [resolving, setResolving] = useState(false);

  const sweep = async () => {
    if (!externalId) return;
    setSweeping(true);
    try {
      const res = await runSweep({ callerExternalId: externalId });
      notifications.show({ color: 'teal', title: 'Sweep done', message: `Inserted ${res.inserted} flags.` });
    } catch (err) {
      notifications.show({ color: 'red', title: 'Sweep failed', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSweeping(false);
    }
  };

  const applyResolve = async () => {
    if (!externalId || !openFlagId) return;
    setResolving(true);
    try {
      await resolve({
        callerExternalId: externalId,
        flagId: openFlagId as any,
        status: newStatus ?? 'acknowledged',
        note: note.trim() || undefined,
      });
      notifications.show({ color: 'teal', title: 'Resolved', message: newStatus ?? 'ok' });
      setOpenFlagId(null);
      setNote('');
    } catch (err) {
      notifications.show({ color: 'red', title: 'Failed', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setResolving(false);
    }
  };

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Operations · Abuse</Title>
        <Text size="sm" c="dimmed">
          Auto-generated flags (margin-bleed, cooldown-bust) plus manual operator flags. Resolve to
          acknowledge, action (after intervening in Users), or dismiss.
        </Text>
      </div>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <StatCard icon={<IconAlertTriangle size={14} />} label="Open" value={summary?.counts.open} signedIn={!!externalId} tone="orange" />
        <StatCard icon={<IconClock size={14} />} label="Acknowledged" value={summary?.counts.acknowledged} signedIn={!!externalId} tone="blue" />
        <StatCard icon={<IconShieldCheck size={14} />} label="Actioned" value={summary?.counts.actioned} signedIn={!!externalId} tone="teal" />
        <StatCard icon={<IconShieldX size={14} />} label="Dismissed" value={summary?.counts.dismissed} signedIn={!!externalId} tone="gray" />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
        <Card padding="md" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <Title order={6} mb={6}>
            Open flags by severity
          </Title>
          <SimpleGrid cols={3} spacing="xs">
            {(['info', 'warn', 'critical'] as const).map((sev) => (
              <Group key={sev} justify="space-between" gap={4}>
                <Badge size="xs" variant="light" color={sev === 'critical' ? 'red' : sev === 'warn' ? 'orange' : 'blue'}>
                  {sev}
                </Badge>
                <Text size="sm" fw={600} ff="monospace">
                  {externalId ? (summary?.bySeverity[sev] ?? 0).toLocaleString() : '—'}
                </Text>
              </Group>
            ))}
          </SimpleGrid>
        </Card>
        <Card padding="md" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <Title order={6} mb={6}>
            Open flags by source
          </Title>
          <SimpleGrid cols={3} spacing="xs">
            {['margin-bleed', 'cooldown-bust', 'manual'].map((src) => (
              <Group key={src} justify="space-between" gap={4}>
                <Badge size="xs" variant="light">
                  {src}
                </Badge>
                <Text size="sm" fw={600} ff="monospace">
                  {externalId ? (summary?.bySource[src] ?? 0).toLocaleString() : '—'}
                </Text>
              </Group>
            ))}
          </SimpleGrid>
        </Card>
      </SimpleGrid>

      <Card padding="md" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <Group gap={6} mb={6}>
          <Title order={6}>Auto-sweep rules</Title>
          {summary?.lastSweepAt && (
            <Badge size="xs" variant="light" leftSection={<IconHistory size={10} />}>
              last sweep {new Date(summary.lastSweepAt).toLocaleString()}
            </Badge>
          )}
        </Group>
        <SimpleGrid cols={{ base: 1, md: 3 }} spacing={6}>
          <RuleRow name="margin-bleed" desc="24h COGS exceeds plan price. Critical when >2×." />
          <RuleRow name="cooldown-bust" desc="≥3 build starts under 10s apart in 24h." />
          <RuleRow name="manual" desc="Operator flag raised from a user's detail drawer." />
        </SimpleGrid>
      </Card>

      <Group>
        <Select
          data={[
            { value: 'open', label: 'Open' },
            { value: 'acknowledged', label: 'Acknowledged' },
            { value: 'actioned', label: 'Actioned' },
            { value: 'dismissed', label: 'Dismissed' },
            { value: '', label: 'All' },
          ]}
          value={status ?? ''}
          onChange={(v) => setStatus(v && v !== '' ? v : null)}
          style={{ width: 180 }}
        />
        <Button
          size="xs"
          leftSection={<IconRefresh size={12} />}
          loading={sweeping}
          onClick={sweep}
          disabled={!externalId}
          title={!externalId ? 'Sign in with an operator role to run a sweep' : undefined}
        >
          Run sweep
        </Button>
      </Group>

      <Box style={{ overflowX: 'auto' }}>
        <Table striped highlightOnHover withTableBorder style={{ minWidth: 900 }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>When</Table.Th>
              <Table.Th>User</Table.Th>
              <Table.Th>Source</Table.Th>
              <Table.Th>Sev</Table.Th>
              <Table.Th>Summary</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {flags === undefined && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed">
                    {externalId
                      ? 'Loading…'
                      : 'Sign in with an operator role to see the flag queue.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {flags && flags.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed">
                    No flags for this filter. The hourly sweep adds margin-bleed and
                    cooldown-bust flags automatically.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {flags?.map((f) => (
              <Table.Tr key={f._id}>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {new Date(f.createdAt).toLocaleString()}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {f.userId}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge size="xs" variant="light">
                    {f.source}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Badge size="xs" variant="light" color={severityColor(f.severity)}>
                    {f.severity}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{f.summary}</Text>
                </Table.Td>
                <Table.Td>
                  <Badge size="xs" variant="light" color={statusColor(f.status)}>
                    {f.status}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Button
                    size="xs"
                    variant="subtle"
                    onClick={() => {
                      setOpenFlagId(f._id);
                      setNewStatus('acknowledged');
                      setNote('');
                    }}
                  >
                    Review
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Box>

      <Drawer
        opened={!!openFlagId}
        onClose={() => setOpenFlagId(null)}
        position="right"
        size="md"
        title="Flag detail"
      >
        {detail && (
          <Stack gap="md">
            <Stack gap={4}>
              <Text size="sm" fw={600}>
                {detail.flag.summary}
              </Text>
              <Text size="xs" c="dimmed">
                {detail.flag.source} · {detail.flag.severity} · created{' '}
                {new Date(detail.flag.createdAt).toLocaleString()}
              </Text>
              {detail.user && (
                <Text size="xs" ff="monospace">
                  {detail.user.email ?? detail.user.externalId}
                </Text>
              )}
              {detail.credits && (
                <Text size="xs" c="dimmed">
                  Plan {detail.credits.planId} · {detail.credits.creditsRemaining} credits remaining
                </Text>
              )}
            </Stack>
            {detail.flag.evidence && (
              <pre
                style={{
                  fontSize: 11,
                  background: 'rgba(255,255,255,0.03)',
                  padding: 10,
                  borderRadius: 6,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {JSON.stringify(detail.flag.evidence, null, 2)}
              </pre>
            )}
            <Select
              label="New status"
              value={newStatus}
              onChange={setNewStatus}
              data={['acknowledged', 'actioned', 'dismissed']}
            />
            <Textarea
              label="Resolution note"
              value={note}
              onChange={(e) => setNote(e.currentTarget.value)}
              minRows={3}
            />
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setOpenFlagId(null)}>
                Cancel
              </Button>
              <Button loading={resolving} onClick={applyResolve} disabled={!externalId}>
                Apply
              </Button>
            </Group>
          </Stack>
        )}
      </Drawer>
    </Stack>
  );
}
