'use client';

import { useMemo } from 'react';
import { Button, ScrollArea, Stack, Text } from '@mantine/core';
import { IconArrowBackUp } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import type { ColorScheme, Message } from '../types';
import { promptHistory } from './promptHistory';

export interface PromptHistoryPanelProps {
  messages: readonly Message[];
  colors: ColorScheme;
  /** Put a past prompt back in the prompt bar. */
  onReuse: (prompt: string) => void;
}

function formatTime(timestamp: string): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function PromptHistoryPanel({ messages, colors, onReuse }: PromptHistoryPanelProps) {
  const t = useTranslations('workspace.promptsPanel');
  const entries = useMemo(() => promptHistory(messages), [messages]);

  if (entries.length === 0) {
    return (
      <Text size="sm" c={colors.textMuted} p="md" data-testid="prompt-history-empty">
        {t('empty')}
      </Text>
    );
  }

  return (
    <ScrollArea style={{ flex: 1, minHeight: 0, height: '100%' }}>
      <Stack gap={0} data-testid="prompt-history">
        {entries.map((entry) => (
          <div
            key={entry.id}
            data-testid="prompt-history-entry"
            style={{ padding: '10px 14px', borderBottom: `1px solid ${colors.border}` }}
          >
            <Text size="xs" c={colors.textMuted}>{formatTime(entry.timestamp)}</Text>
            <Text size="sm" c={colors.text} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} mt={2}>
              {entry.prompt}
            </Text>
            <Text size="xs" c={colors.textSecondary} mt={4} style={{ overflowWrap: 'anywhere' }}>
              {entry.outcome ?? t('noOutcome')}
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              mt={6}
              leftSection={<IconArrowBackUp size={12} />}
              onClick={() => onReuse(entry.prompt)}
            >
              {t('reuse')}
            </Button>
          </div>
        ))}
      </Stack>
    </ScrollArea>
  );
}
