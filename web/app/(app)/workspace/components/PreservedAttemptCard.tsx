'use client';

import { Button, Group, Text } from '@mantine/core';
import { IconArrowBackUp, IconFileDiff } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import type { PreservedAttempt } from '../types';

export interface PreservedAttemptCardProps {
  attempt: PreservedAttempt;
  isDark: boolean;
  onShowDiff: () => void;
  onKeep: () => void;
  disabled?: boolean;
}

/**
 * Shown over the kept preview when a follow-up failed its checks and was
 * rolled back. The work is not lost: the backend saved it, and the user can
 * read the diff or keep it anyway.
 */
export function PreservedAttemptCard({ attempt, isDark, onShowDiff, onKeep, disabled = false }: PreservedAttemptCardProps) {
  const t = useTranslations('workspace.easy.attempt');
  return (
    <div
      role="alert"
      data-testid="preserved-attempt-card"
      style={{
        width: 'min(760px, 96vw)',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '8px 12px',
        borderRadius: 8,
        border: `1px solid ${isDark ? 'rgba(234, 179, 8, 0.4)' : 'rgba(202, 138, 4, 0.35)'}`,
        background: isDark ? 'rgba(113, 63, 18, 0.3)' : 'rgba(254, 249, 195, 0.8)',
        flexShrink: 0,
      }}
    >
      <Text size="sm" fw={700} c={isDark ? '#fde68a' : '#854d0e'}>{t('title')}</Text>
      <Text size="xs" style={{ color: isDark ? 'rgba(255,255,255,0.65)' : 'rgba(0,0,0,0.65)', lineHeight: 1.5 }}>
        {t('body', { count: attempt.fileCount })}
      </Text>
      <Group gap={6} wrap="wrap">
        <Button
          size="xs"
          radius="md"
          leftSection={<IconArrowBackUp size={14} />}
          onClick={onKeep}
          disabled={disabled}
          data-testid="preserved-attempt-keep"
        >
          {t('keep')}
        </Button>
        <Button
          size="xs"
          radius="md"
          variant="subtle"
          color="gray"
          leftSection={<IconFileDiff size={14} />}
          onClick={onShowDiff}
          data-testid="preserved-attempt-diff"
        >
          {t('showDiff')}
        </Button>
      </Group>
    </div>
  );
}
