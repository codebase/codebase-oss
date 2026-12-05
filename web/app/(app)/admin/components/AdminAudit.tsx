'use client';

import { useState } from 'react';
import { useQuery } from 'convex/react';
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
  TextInput,
  Title,
} from '@mantine/core';
import { IconHistory, IconUserBolt, IconBolt } from '@tabler/icons-react';
import { AdminStatCard as StatCard } from './AdminStatCard';

type AuditRow = {
  _id: string;
  actor: string;
  actorEmail?: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: unknown;
  after?: unknown;
  reason: string;
  at: number;
};

export function AdminAudit() {
  const externalId = useAdminCallerId();

  const [actorFilter, setActorFilter] = useState('');
  const [targetTypeFilter, setTargetTypeFilter] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<AuditRow | null>(null);

  const entries = useQuery(
    api.admin.audit.list,
    externalId
      ? {
          callerExternalId: externalId,
          limit: 200,
          actor: actorFilter.trim() || undefined,
          targetType: targetTypeFilter || undefined,
        }
      : 'skip',
  ) as AuditRow[] | undefined;

  // The filter menu is built from what has actually been written, so adding an
  // operator surface makes its rows browsable without touching this list.
  const targetTypes = useQuery(
    api.admin.audit.targetTypes,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as { types: Array<{ targetType: string; count: number }>; scanned: number } | undefined;

  const summary = useQuery(
    api.admin.audit.summary,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as
    | {
        entriesLast24h: number;
        actorsLast24h: number;
        actionsLast24h: number;
        topActions: Array<{ action: string; count: number }>;
      }
    | undefined;

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Audit</Title>
        <Text size="sm" c="dimmed">
          Every admin mutation writes here with a before/after snapshot and the operator's reason.
          Append-only; nothing on this page edits it.
        </Text>
      </div>

      <SimpleGrid cols={{ base: 2, md: 3 }} spacing="sm">
        <StatCard icon={<IconHistory size={14} />} label="Entries (24h)" value={summary?.entriesLast24h} signedIn={!!externalId} tone="blue" />
        <StatCard icon={<IconUserBolt size={14} />} label="Actors (24h)" value={summary?.actorsLast24h} signedIn={!!externalId} tone="grape" />
        <StatCard icon={<IconBolt size={14} />} label="Action types" value={summary?.actionsLast24h} signedIn={!!externalId} tone="teal" />
      </SimpleGrid>

      <Card padding="md" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <Title order={6} mb={6}>
          Top actions (24h)
        </Title>
        {(!summary || summary.topActions.length === 0) && (
          <Text size="11px" c="dimmed">
            {externalId ? 'No mutations in the last 24h.' : 'Sign in to see activity.'}
          </Text>
        )}
        {summary && summary.topActions.length > 0 && (
          <Stack gap={4}>
            {summary.topActions.map((t) => (
              <Group key={t.action} justify="space-between" gap={4}>
                <Badge size="xs" variant="light">
                  {t.action}
                </Badge>
                <Text size="xs" fw={600} ff="monospace">
                  {t.count}
                </Text>
              </Group>
            ))}
          </Stack>
        )}
      </Card>

      <LogView
        entries={entries}
        actor={actorFilter}
        setActor={setActorFilter}
        targetType={targetTypeFilter}
        setTargetType={setTargetTypeFilter}
        targetTypes={targetTypes?.types ?? []}
        onOpen={setOpenRow}
        signedIn={!!externalId}
      />

      <Drawer
        opened={!!openRow}
        onClose={() => setOpenRow(null)}
        position="right"
        size="lg"
        title={openRow ? openRow.action : ''}
      >
        {openRow && (
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              {new Date(openRow.at).toLocaleString()} · actor{' '}
              <code>{openRow.actorEmail ?? openRow.actor}</code>
            </Text>
            <Text size="sm">
              <b>{openRow.targetType}</b>: <code>{openRow.targetId}</code>
            </Text>
            <Text size="sm">
              <b>Reason:</b> {openRow.reason}
            </Text>
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                Before
              </Text>
              <pre style={preStyle}>{JSON.stringify(openRow.before ?? null, null, 2)}</pre>
            </Stack>
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                After
              </Text>
              <pre style={preStyle}>{JSON.stringify(openRow.after ?? null, null, 2)}</pre>
            </Stack>
          </Stack>
        )}
      </Drawer>
    </Stack>
  );
}

function LogView({
  entries,
  actor,
  setActor,
  targetType,
  setTargetType,
  targetTypes,
  onOpen,
  signedIn,
}: {
  entries: AuditRow[] | undefined;
  actor: string;
  setActor: (v: string) => void;
  targetType: string | null;
  setTargetType: (v: string | null) => void;
  targetTypes: Array<{ targetType: string; count: number }>;
  onOpen: (r: AuditRow) => void;
  signedIn: boolean;
}) {
  return (
    <Stack gap="sm">
      <Group wrap="wrap" gap="sm">
        <TextInput
          placeholder="Filter by actor externalId"
          value={actor}
          onChange={(e) => setActor(e.currentTarget.value)}
          style={{ minWidth: 260 }}
        />
        <Select
          placeholder="All target types"
          clearable
          searchable
          value={targetType}
          onChange={setTargetType}
          data={targetTypes.map((t) => ({
            value: t.targetType,
            label: `${t.targetType} (${t.count})`,
          }))}
          style={{ minWidth: 240 }}
        />
      </Group>
      <Box style={{ overflowX: 'auto' }}>
        <Table striped highlightOnHover withTableBorder style={{ minWidth: 900 }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>When</Table.Th>
              <Table.Th>Actor</Table.Th>
              <Table.Th>Action</Table.Th>
              <Table.Th>Target</Table.Th>
              <Table.Th>Reason</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {entries === undefined && (
              <Table.Tr>
                <Table.Td colSpan={6}>
                  <Text c="dimmed">
                    {signedIn
                      ? 'Loading…'
                      : 'Sign in with an operator role to view the audit log.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {entries && entries.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={6}>
                  <Text c="dimmed">
                    No audit entries yet — they'll appear here as operators mutate state.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {entries?.map((e) => (
              <Table.Tr key={e._id}>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {new Date(e.at).toLocaleString()}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {e.actorEmail ?? e.actor}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Badge size="xs" variant="light">
                    {e.action}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {e.targetType}:{e.targetId}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs">{e.reason}</Text>
                </Table.Td>
                <Table.Td>
                  <Button size="xs" variant="subtle" onClick={() => onOpen(e)}>
                    Diff
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Box>
    </Stack>
  );
}

const preStyle: React.CSSProperties = {
  fontSize: 11,
  background: 'rgba(255,255,255,0.03)',
  padding: 10,
  borderRadius: 6,
  whiteSpace: 'pre-wrap',
  maxHeight: 240,
  overflow: 'auto',
};
