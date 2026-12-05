'use client';

import { useMemo } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Code,
  CopyButton,
  Divider,
  Group,
  ScrollArea,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconCopy, IconTrash } from '@tabler/icons-react';
import type { DebugEntry } from '@/lib/debug/debugStore';

function formatTime(ts: number): string {
  const d = new Date(ts);
  return (
    d.toLocaleTimeString(undefined, { hour12: false }) +
    '.' +
    String(d.getMilliseconds()).padStart(3, '0')
  );
}

function levelColor(level: DebugEntry['level']): string {
  if (level === 'error') return 'red';
  if (level === 'warn') return 'yellow';
  return 'blue';
}

function entryToText(entry: DebugEntry): string {
  const parts = [
    `[${new Date(entry.timestamp).toISOString()}] ${entry.level.toUpperCase()} — ${entry.title}`,
    entry.message,
  ];
  if (entry.source) parts.push(`Source: ${entry.source}`);
  if (entry.context && Object.keys(entry.context).length > 0) {
    parts.push(`Context: ${JSON.stringify(entry.context, null, 2)}`);
  }
  if (entry.stack) parts.push(`Stack:\n${entry.stack}`);
  return parts.join('\n');
}

export function allEntriesToText(entries: DebugEntry[]): string {
  return entries.map(entryToText).join('\n\n---\n\n');
}

export interface DebugEntriesViewProps {
  entries: DebugEntry[];
  focusedEntryId: string | null;
  onFocus: (id: string) => void;
  onClear?: () => void;
  /** Width of the left list column. Defaults to 40% which works in both the
   *  full-width overlay and the workspace bottom dock. */
  listWidth?: string | number;
  emptyLabel?: string;
}

export function DebugEntriesView({
  entries,
  focusedEntryId,
  onFocus,
  onClear,
  listWidth = '40%',
  emptyLabel = 'No errors captured.',
}: DebugEntriesViewProps) {
  const focused = useMemo(
    () => entries.find((entry) => entry.id === focusedEntryId) ?? null,
    [entries, focusedEntryId],
  );

  return (
    <Box style={{ flex: 1, minHeight: 0, display: 'flex' }}>
      <Box style={{ width: listWidth, borderRight: '1px solid var(--mantine-color-dark-4)', minHeight: 0 }}>
        <ScrollArea h="100%" type="auto">
          {entries.length === 0 ? (
            <Text p="md" size="sm" c="dimmed">{emptyLabel}</Text>
          ) : (
            <Stack gap={0}>
              {entries.map((entry) => {
                const active = entry.id === focusedEntryId;
                return (
                  <Box
                    key={entry.id}
                    onClick={() => onFocus(entry.id)}
                    px="sm"
                    py={6}
                    style={{
                      cursor: 'pointer',
                      backgroundColor: active ? 'var(--mantine-color-dark-5)' : undefined,
                      borderBottom: '1px solid var(--mantine-color-dark-6)',
                    }}
                  >
                    <Group gap={6} wrap="nowrap">
                      <Badge size="xs" color={levelColor(entry.level)} variant="filled">
                        {entry.level}
                      </Badge>
                      <Text size="xs" c="dimmed" style={{ fontFamily: 'monospace' }}>
                        {formatTime(entry.timestamp)}
                      </Text>
                    </Group>
                    <Text size="sm" fw={500} lineClamp={1}>{entry.title}</Text>
                    <Text size="xs" c="dimmed" lineClamp={2}>{entry.message}</Text>
                  </Box>
                );
              })}
            </Stack>
          )}
        </ScrollArea>
      </Box>

      <Box style={{ flex: 1, minHeight: 0 }}>
        <ScrollArea h="100%" type="auto">
          {focused ? (
            <Stack gap="sm" p="md">
              <Group justify="space-between" wrap="nowrap">
                <Group gap="xs">
                  <Badge color={levelColor(focused.level)} variant="filled">{focused.level}</Badge>
                  <Text fw={600}>{focused.title}</Text>
                </Group>
                <Group gap="xs" wrap="nowrap">
                  <CopyButton value={entryToText(focused)}>
                    {({ copied, copy }) => (
                      <Button
                        size="xs"
                        variant="light"
                        leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                        onClick={copy}
                      >
                        {copied ? 'Copied' : 'Copy entry'}
                      </Button>
                    )}
                  </CopyButton>
                  {onClear && entries.length > 0 && (
                    <Tooltip label="Clear all" withArrow>
                      <ActionIcon variant="subtle" size="sm" onClick={onClear} aria-label="Clear entries">
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                </Group>
              </Group>
              <Text size="xs" c="dimmed">{new Date(focused.timestamp).toISOString()}</Text>
              <Divider />
              <Text size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{focused.message}</Text>
              {focused.source && (
                <>
                  <Text size="xs" c="dimmed" fw={600}>Source</Text>
                  <Code block>{focused.source}</Code>
                </>
              )}
              {focused.context && Object.keys(focused.context).length > 0 && (
                <>
                  <Text size="xs" c="dimmed" fw={600}>Context</Text>
                  <Code block>{JSON.stringify(focused.context, null, 2)}</Code>
                </>
              )}
              {focused.stack && (
                <>
                  <Text size="xs" c="dimmed" fw={600}>Stack</Text>
                  <Code block style={{ fontSize: 11 }}>{focused.stack}</Code>
                </>
              )}
            </Stack>
          ) : (
            <Text p="md" size="sm" c="dimmed">Select an entry to see details.</Text>
          )}
        </ScrollArea>
      </Box>
    </Box>
  );
}
