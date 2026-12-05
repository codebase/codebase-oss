import { notifications } from '@mantine/notifications';
import { ActionIcon, Group, Text, Tooltip } from '@mantine/core';
import { IconBug } from '@tabler/icons-react';
import { debugStore, type DebugLevel } from './debugStore';

interface NotifyErrorOptions {
  title: string;
  message: string;
  error?: unknown;
  context?: Record<string, unknown>;
  source?: string;
  level?: DebugLevel;
  /** Override Mantine notification color. Defaults to red for error, yellow for warn. */
  color?: string;
  /** Optional auto-close override (ms, or false to require dismissal). */
  autoClose?: number | false;
}

/**
 * Show an error toast AND record the full details in the debug log.
 * The toast includes a bug icon that opens the debug panel focused on this entry.
 */
export function notifyError(opts: NotifyErrorOptions): string {
  const level: DebugLevel = opts.level ?? 'error';
  const err = opts.error;
  const stack = err instanceof Error ? err.stack : undefined;
  const detail = err instanceof Error ? err.message : err != null ? String(err) : undefined;

  const entryId = debugStore.add({
    level,
    title: opts.title,
    message: detail ? `${opts.message} — ${detail}` : opts.message,
    stack,
    context: opts.context,
    source: opts.source,
  });

  if (level === 'error') {
    console.error(`[${opts.title}]`, opts.message, err ?? '', opts.context ?? '');
  } else if (level === 'warn') {
    console.warn(`[${opts.title}]`, opts.message, err ?? '', opts.context ?? '');
  }

  notifications.show({
    id: entryId,
    title: opts.title,
    color: opts.color ?? (level === 'error' ? 'red' : level === 'warn' ? 'yellow' : 'blue'),
    autoClose: opts.autoClose ?? (level === 'error' ? 8000 : 5000),
    withCloseButton: true,
    message: (
      <Group gap="xs" wrap="nowrap" align="flex-start" justify="space-between">
        <Text size="sm" style={{ flex: 1, wordBreak: 'break-word' }}>
          {opts.message}
        </Text>
        <Tooltip label="Open debug panel (⇧⌘ Q → W → E)" withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            aria-label="Open debug details"
            onClick={(e) => {
              e.stopPropagation();
              debugStore.focus(entryId);
            }}
          >
            <IconBug size={14} />
          </ActionIcon>
        </Tooltip>
      </Group>
    ),
  });

  return entryId;
}
