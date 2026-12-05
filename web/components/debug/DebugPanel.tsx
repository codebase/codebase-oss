'use client';

import { useEffect, useSyncExternalStore } from 'react';
import {
  ActionIcon,
  Badge,
  Box,
  Group,
  Paper,
  Switch,
  Text,
  Tooltip,
  CopyButton,
} from '@mantine/core';
import {
  IconBug,
  IconCheck,
  IconCopy,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { debugStore } from '@/lib/debug/debugStore';
import { DebugEntriesView, allEntriesToText } from './DebugEntriesView';

const PANEL_HEIGHT = 360;

export function DebugPanel() {
  const state = useSyncExternalStore(
    debugStore.subscribe,
    debugStore.getSnapshot,
    debugStore.getServerSnapshot,
  );

  useEffect(() => {
    debugStore.attachGlobalHandlers();
  }, []);

  // Hotkey: hold Shift+Cmd and press Q → W → E in sequence within 1.5s.
  // This is the only trigger on pages that don't expose the workspace
  // DEBUG tab — workspace pages also surface an explicit "expand" button.
  useEffect(() => {
    const EXPECTED = ['q', 'w', 'e'] as const;
    const WINDOW_MS = 1500;
    let step = 0;
    let lastPressAt = 0;

    const handler = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (!e.metaKey || !e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (!['q', 'w', 'e'].includes(key)) return;

      const now = Date.now();
      if (now - lastPressAt > WINDOW_MS) step = 0;

      if (key === EXPECTED[step]) {
        e.preventDefault();
        lastPressAt = now;
        step += 1;
        if (step >= EXPECTED.length) {
          debugStore.toggleOpen();
          step = 0;
        }
      } else {
        step = key === EXPECTED[0] ? 1 : 0;
        lastPressAt = step > 0 ? now : 0;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  if (!state.open) return null;

  const entries = state.entries;

  return (
    <Paper
      shadow="xl"
      withBorder
      radius={0}
      style={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        height: PANEL_HEIGHT,
        zIndex: 1000,
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'var(--mantine-color-dark-7)',
      }}
    >
      <Group px="md" py="xs" justify="space-between" wrap="nowrap" style={{ borderBottom: '1px solid var(--mantine-color-dark-4)' }}>
        <Group gap="sm" wrap="nowrap">
          <IconBug size={16} />
          <Text fw={600} size="sm">Debug panel</Text>
          <Badge size="sm" variant="light" color="gray">{entries.length} entries</Badge>
          <Text size="xs" c="dimmed">⇧⌘ Q → W → E to toggle</Text>
        </Group>
        <Group gap="xs" wrap="nowrap">
          <Switch
            size="xs"
            label="Debug mode"
            checked={state.debugMode}
            onChange={(e) => debugStore.setDebugMode(e.currentTarget.checked)}
          />
          <CopyButton value={allEntriesToText(entries)}>
            {({ copied, copy }) => (
              <Tooltip label={copied ? 'Copied' : 'Copy all'} withArrow>
                <ActionIcon variant="subtle" size="sm" onClick={copy} disabled={entries.length === 0}>
                  {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
                </ActionIcon>
              </Tooltip>
            )}
          </CopyButton>
          <Tooltip label="Clear" withArrow>
            <ActionIcon
              variant="subtle"
              size="sm"
              onClick={() => debugStore.clear()}
              disabled={entries.length === 0}
              aria-label="Clear entries"
            >
              <IconTrash size={14} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="Close" withArrow>
            <ActionIcon variant="subtle" size="sm" onClick={() => debugStore.setOpen(false)} aria-label="Close debug panel">
              <IconX size={14} />
            </ActionIcon>
          </Tooltip>
        </Group>
      </Group>

      <Box style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <DebugEntriesView
          entries={entries}
          focusedEntryId={state.focusedEntryId}
          onFocus={(id) => debugStore.focus(id)}
        />
      </Box>
    </Paper>
  );
}
