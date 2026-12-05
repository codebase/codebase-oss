'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from 'convex/react';
import { useSession } from 'next-auth/react';
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Code,
  Divider,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconArrowLeft,
  IconDatabase,
  IconRefresh,
  IconSearch,
} from '@tabler/icons-react';
import { api } from '@/convex/_generated/api';
import { useUserProfile } from '../../../hooks/useUserProfile';

type RecordValue = string | number | boolean | null | undefined | Record<string, unknown> | unknown[];
type DataRecord = Record<string, RecordValue>;

interface TableResult {
  name: string;
  records: DataRecord[];
  columns: string[];
  cursor: string | null;
}

interface DataPayload {
  generatedAt: string;
  workspaceUuid: string;
  project: {
    id: string;
    uuid: string;
    name: string;
    ownerUserId: string;
  };
  backend: {
    appId: string;
    baseUrl: string;
  };
  discoveredTables: string[];
  tables: TableResult[];
}

function stringifyValue(value: RecordValue): string {
  if (value === null || typeof value === 'undefined') return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function shortValue(value: RecordValue): string {
  const text = stringifyValue(value);
  return text.length > 96 ? `${text.slice(0, 96)}...` : text;
}

function recordTitle(record: DataRecord) {
  for (const key of ['title', 'name', 'email', 'content', 'label', 'slug', 'id']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return 'Record';
}

function prettifyName(name: string) {
  return name.replaceAll('_', ' ');
}

export default function TrailbaseDataExplorer({ workspaceId, embedded = false }: { workspaceId: string; embedded?: boolean }) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const colors = {
    page: isDark ? '#07080c' : '#f4f6fb',
    panel: isDark ? '#101218' : '#ffffff',
    panelSoft: isDark ? '#151821' : '#f7f8fb',
    border: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.12)',
    text: isDark ? '#f4f7fb' : '#111827',
    muted: isDark ? '#9aa4b2' : '#64748b',
    accent: '#3b82f6',
  };

  const { userId } = useUserProfile();
  const { data: authSession, status: authStatus } = useSession();
  const viewerUserId = authStatus === 'authenticated'
    ? (authSession?.user?.id || authSession?.user?.email || userId)
    : authStatus === 'unauthenticated'
      ? userId
      : null;
  const project = useQuery(
    api.projects.getByUuid,
    workspaceId && viewerUserId ? { uuid: workspaceId, viewerUserId } : 'skip',
  );
  const [data, setData] = useState<DataPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTable, setActiveTable] = useState<string | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<DataRecord | null>(null);
  const [search, setSearch] = useState('');
  const isOwner = Boolean(project?.isOwner);

  const loadData = async () => {
    if (!workspaceId || !userId || !isOwner) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/workspace/${encodeURIComponent(workspaceId)}/trailbase/data?userId=${encodeURIComponent(userId)}`,
        { cache: 'no-store' },
      );
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.message || payload?.error || 'Unable to load TrailBase data');
      }
      setData(payload as DataPayload);
      const firstTable = (payload as DataPayload).tables[0]?.name || null;
      setActiveTable((current) => current || firstTable);
      setSelectedRecord((payload as DataPayload).tables[0]?.records[0] || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, userId, isOwner]);

  const table = useMemo(() => {
    return data?.tables.find((item) => item.name === activeTable) || data?.tables[0] || null;
  }, [activeTable, data]);

  const filteredRecords = useMemo(() => {
    if (!table) return [];
    const needle = search.trim().toLowerCase();
    if (!needle) return table.records;
    return table.records.filter((record) => JSON.stringify(record).toLowerCase().includes(needle));
  }, [search, table]);

  useEffect(() => {
    setSelectedRecord(filteredRecords[0] || null);
  }, [activeTable, filteredRecords]);

  const projectLoading = authStatus === 'loading' || !viewerUserId || project === undefined;

  return (
    <Box
      mih={embedded ? undefined : '100vh'}
      bg={colors.page}
      c={colors.text}
      style={{ display: 'flex', flexDirection: 'column', height: embedded ? '100%' : undefined }}
    >
      {!embedded && (
      <Box
        px={24}
        py={14}
        style={{
          borderBottom: `1px solid ${colors.border}`,
          background: colors.panel,
        }}
      >
        <Group justify="space-between" align="center" wrap="nowrap">
          <Group gap={12} wrap="nowrap">
            <Tooltip label="Back to workspace" withArrow>
              <ActionIcon
                component={Link}
                href={`/workspace/${workspaceId}`}
                variant="subtle"
                color="gray"
                size="lg"
                radius={8}
                aria-label="Back to workspace"
              >
                <IconArrowLeft size={18} />
              </ActionIcon>
            </Tooltip>
            <IconDatabase size={22} color={colors.accent} />
            <Box>
              <Title order={1} size="h3" lh={1.15}>TrailBase Data</Title>
              <Text size="xs" c={colors.muted} ff="monospace">
                {workspaceId}
              </Text>
            </Box>
          </Group>
          <Group gap={8} wrap="nowrap">
            {data?.backend.appId && (
              <Badge variant="light" color="blue" radius={6}>
                {data.backend.appId}
              </Badge>
            )}
            <Button
              size="xs"
              variant="default"
              radius={8}
              leftSection={<IconRefresh size={14} />}
              loading={loading}
              onClick={loadData}
              disabled={!isOwner}
            >
              Refresh
            </Button>
          </Group>
        </Group>
      </Box>
      )}

      {projectLoading ? (
        <Group justify="center" align="center" mih="70vh">
          <Loader size="sm" />
        </Group>
      ) : !project ? (
        <Box p={24}>
          <Alert color="red" radius={8}>
            This workspace is unavailable. It may have been deleted or you may need access from its owner.
          </Alert>
        </Box>
      ) : !isOwner ? (
        <Box p={24}>
          <Alert color="red" radius={8}>Only the workspace owner can read this TrailBase admin view.</Alert>
        </Box>
      ) : (
        <Box p={embedded ? 12 : 20} style={{ flex: 1, minHeight: 0, overflow: embedded ? 'auto' : undefined }}>
          {embedded && (
            <Group justify="space-between" align="center" mb={12} wrap="nowrap">
              <Group gap={8} wrap="nowrap">
                <IconDatabase size={16} color={colors.accent} />
                <Text fw={700} size="sm">TrailBase Data</Text>
                {data?.backend.appId && (
                  <Badge variant="light" color="blue" radius={6} size="xs">
                    {data.backend.appId}
                  </Badge>
                )}
              </Group>
              <Button
                size="compact-xs"
                variant="default"
                radius={6}
                leftSection={<IconRefresh size={12} />}
                loading={loading}
                onClick={loadData}
                disabled={!isOwner}
              >
                Refresh
              </Button>
            </Group>
          )}
          <Stack gap={embedded ? 10 : 16} h="100%">
            {error && <Alert color="red" radius={8}>{error}</Alert>}

            <Group align="stretch" gap={embedded ? 8 : 12}>
              {(data?.tables || []).map((item) => (
                <Paper
                  key={item.name}
                  component="button"
                  type="button"
                  radius={8}
                  p={embedded ? 'sm' : 'md'}
                  withBorder
                  onClick={() => setActiveTable(item.name)}
                  style={{
                    flex: '1 1 160px',
                    minWidth: embedded ? 120 : 160,
                    textAlign: 'left',
                    background: activeTable === item.name ? 'rgba(59,130,246,0.12)' : colors.panel,
                    borderColor: activeTable === item.name ? 'rgba(59,130,246,0.55)' : colors.border,
                    cursor: 'pointer',
                  }}
                >
                  <Text size={embedded ? 'xs' : 'sm'} fw={700}>{prettifyName(item.name)}</Text>
                  <Text size={embedded ? 'lg' : 'xl'} fw={800} mt={4}>{item.records.length}</Text>
                  <Text size="xs" c={colors.muted}>{item.columns.length} columns</Text>
                </Paper>
              ))}
            </Group>

            {!data && loading && (
              <Group justify="center" align="center" h={240}>
                <Loader size="sm" />
              </Group>
            )}

            {data && data.tables.length === 0 && (
              <Paper radius={8} p="lg" withBorder bg={colors.panel}>
                <Text fw={700}>No readable TrailBase record tables found.</Text>
                <Text size="sm" c={colors.muted} mt={4}>
                  {data.discoveredTables.length} candidate tables checked for this project.
                </Text>
              </Paper>
            )}

            {table && (
              <Group align="stretch" gap={embedded ? 10 : 16} style={{ flex: 1, minHeight: 0 }} wrap={embedded ? 'wrap' : 'nowrap'}>
                <Paper radius={8} withBorder bg={colors.panel} style={{ flex: '1 1 62%', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                  <Box p={embedded ? 'sm' : 'md'} style={{ borderBottom: `1px solid ${colors.border}` }}>
                    <Group justify="space-between" align="center" wrap="nowrap">
                      <Box>
                        <Text fw={800} size={embedded ? 'sm' : undefined}>{prettifyName(table.name)}</Text>
                        <Text size="xs" c={colors.muted}>{filteredRecords.length} records loaded</Text>
                      </Box>
                      <TextInput
                        size="xs"
                        leftSection={<IconSearch size={14} />}
                        placeholder="Search records"
                        value={search}
                        onChange={(event) => setSearch(event.currentTarget.value)}
                        w={embedded ? 180 : 240}
                        radius={8}
                      />
                    </Group>
                  </Box>
                  <ScrollArea style={{ flex: embedded ? 1 : undefined }} h={embedded ? undefined : 'calc(100vh - 330px)'}>
                    <Table striped highlightOnHover withColumnBorders stickyHeader>
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th miw={embedded ? 160 : 240}>Record</Table.Th>
                          {table.columns.slice(0, embedded ? 4 : 8).map((column) => (
                            <Table.Th key={column} miw={embedded ? 100 : 160}>{prettifyName(column)}</Table.Th>
                          ))}
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {filteredRecords.map((record, index) => (
                          <Table.Tr
                            key={String(record.id || index)}
                            onClick={() => setSelectedRecord(record)}
                            style={{
                              cursor: 'pointer',
                              background: selectedRecord === record ? 'rgba(59,130,246,0.12)' : undefined,
                            }}
                          >
                            <Table.Td>
                              <Text size="sm" fw={650} lineClamp={2}>{recordTitle(record)}</Text>
                              {record.id !== undefined && (
                                <Text size="xs" c={colors.muted} ff="monospace" mt={3}>
                                  {shortValue(record.id)}
                                </Text>
                              )}
                            </Table.Td>
                            {table.columns.slice(0, embedded ? 4 : 8).map((column) => (
                              <Table.Td key={column}>
                                <Text size="sm" lineClamp={3}>{shortValue(record[column])}</Text>
                              </Table.Td>
                            ))}
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  </ScrollArea>
                </Paper>

                <Paper radius={8} withBorder bg={colors.panel} style={{ flex: embedded ? '1 1 100%' : '0 0 420px', minWidth: 0, display: 'flex', flexDirection: 'column', maxHeight: embedded ? 300 : undefined }}>
                  <Box p={embedded ? 'sm' : 'md'} style={{ borderBottom: `1px solid ${colors.border}` }}>
                    <Text fw={800} size={embedded ? 'sm' : undefined}>Record Detail</Text>
                    <Text size="xs" c={colors.muted}>{selectedRecord ? recordTitle(selectedRecord) : 'No record selected'}</Text>
                  </Box>
                  <ScrollArea style={{ flex: embedded ? 1 : undefined }} h={embedded ? undefined : 'calc(100vh - 330px)'}>
                    <Box p={embedded ? 'sm' : 'md'}>
                      {selectedRecord ? (
                        <Code block c={colors.text} bg={colors.panelSoft} style={{ userSelect: 'text', whiteSpace: 'pre-wrap', fontSize: embedded ? 11 : undefined }}>
                          {JSON.stringify(selectedRecord, null, 2)}
                        </Code>
                      ) : (
                        <Text size="sm" c={colors.muted}>No record selected.</Text>
                      )}
                      <Divider my="md" />
                      <Text size="xs" c={colors.muted}>Backend</Text>
                      <Anchor size="xs" href={data?.backend.baseUrl} target="_blank" rel="noreferrer">
                        {data?.backend.baseUrl}
                      </Anchor>
                    </Box>
                  </ScrollArea>
                </Paper>
              </Group>
            )}
          </Stack>
        </Box>
      )}
    </Box>
  );
}
