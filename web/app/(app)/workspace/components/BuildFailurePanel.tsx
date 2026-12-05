'use client';

import { Button, Group, Text } from '@mantine/core';
import { IconDownload, IconEdit, IconExternalLink, IconLifebuoy, IconLogin, IconRefresh, IconCreditCard } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import type { BuildLogEntry, BuildOutcome } from '../types';
import { buildFailureCopy, buildFailureDetail, buildFailureLogText } from './buildFailureCopy';

export interface BuildFailurePanelProps {
  outcome: BuildOutcome;
  stopCause: string | null;
  stopMessage: string | null;
  buildLog: BuildLogEntry[];
  isDark: boolean;
  /** Re-run the last prompt. Absent when there is nothing to re-run. */
  onRetry?: () => void;
  onEditPrompt: () => void;
  onSignIn: () => void;
  retryDisabled?: boolean;
  /** For a refused build: the account's running build, which can be watched or stopped there. */
  runningBuildHref?: string | null;
  /** One-line strip above a kept preview instead of the full centered card. */
  compact?: boolean;
}

const SUPPORT_EMAIL = 'support@codebase.design';

/**
 * Why the last build stopped and what to do next. Replaces the bare "BUILD
 * STOPPED" title: each cause gets its own explanation and a primary action
 * (retry, sign in, add credits), plus logs and support when something broke.
 */
export function BuildFailurePanel({
  outcome,
  stopCause,
  stopMessage,
  buildLog,
  isDark,
  onRetry,
  onEditPrompt,
  onSignIn,
  retryDisabled = false,
  runningBuildHref = null,
  compact = false,
}: BuildFailurePanelProps) {
  const t = useTranslations('workspace.easy.failure');
  const copy = buildFailureCopy(outcome, stopCause, stopMessage);
  const detail = buildFailureDetail(stopMessage);
  const supportSubject = encodeURIComponent(`Build failure help: ${stopCause ?? copy.kind}`);

  const downloadLogs = () => {
    const blob = new Blob([buildFailureLogText(stopCause, stopMessage, buildLog)], { type: 'text/plain;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = 'codebase-build-logs.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(href);
  };

  const viewRunningBuild = copy.kind === 'build-rejected' && runningBuildHref ? (
    <Button
      size="xs"
      radius="md"
      leftSection={<IconExternalLink size={14} />}
      component="a"
      href={runningBuildHref}
      data-testid="build-failure-view-running"
    >
      {t('actions.viewRunningBuild')}
    </Button>
  ) : null;

  const primary = copy.primary === 'sign-in' ? (
    <Button size="xs" radius="md" leftSection={<IconLogin size={14} />} onClick={onSignIn} data-testid="build-failure-sign-in">
      {t('actions.signIn')}
    </Button>
  ) : copy.primary === 'add-credits' ? (
    <Button size="xs" radius="md" leftSection={<IconCreditCard size={14} />} component="a" href="/settings/billing" data-testid="build-failure-add-credits">
      {t('actions.addCredits')}
    </Button>
  ) : onRetry ? (
    <Button
      size="xs"
      radius="md"
      leftSection={<IconRefresh size={14} />}
      onClick={onRetry}
      disabled={retryDisabled}
      data-testid="build-failure-retry"
    >
      {t('actions.retry')}
    </Button>
  ) : null;

  const muted = isDark ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.6)';

  return (
    <div
      role="alert"
      data-testid="build-failure-panel"
      data-failure-kind={copy.kind}
      style={{
        width: compact ? 'min(760px, 96vw)' : '100%',
        maxWidth: compact ? undefined : 520,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        alignItems: compact ? 'stretch' : 'center',
        gap: compact ? 6 : 10,
        padding: compact ? '8px 12px' : '16px',
        borderRadius: compact ? 8 : 14,
        border: `1px solid ${isDark ? 'rgba(239, 68, 68, 0.4)' : 'rgba(239, 68, 68, 0.3)'}`,
        background: isDark ? 'rgba(127, 29, 29, 0.28)' : 'rgba(254, 226, 226, 0.7)',
        textAlign: compact ? 'left' : 'center',
        flexShrink: 0,
      }}
    >
      <Text size="sm" fw={700} c={isDark ? '#fecaca' : '#991b1b'} data-testid="build-failure-title">
        {t(copy.titleKey)}
      </Text>
      <Text size="xs" style={{ color: muted, lineHeight: 1.55 }}>
        {t(copy.bodyKey)}
      </Text>
      {detail && (
        <Text size="xs" style={{ color: muted, fontStyle: 'italic', overflowWrap: 'anywhere' }} data-testid="build-failure-detail">
          {detail}
        </Text>
      )}
      <Group gap={6} justify={compact ? 'flex-start' : 'center'} wrap="wrap" mt={compact ? 0 : 4}>
        {viewRunningBuild}
        {primary}
        <Button size="xs" radius="md" variant="subtle" color="gray" leftSection={<IconEdit size={14} />} onClick={onEditPrompt} data-testid="build-failure-edit">
          {t('actions.editPrompt')}
        </Button>
        {copy.offerSupport && (
          <>
            <Button size="xs" radius="md" variant="subtle" color="gray" leftSection={<IconDownload size={14} />} onClick={downloadLogs} data-testid="build-failure-logs">
              {t('actions.downloadLogs')}
            </Button>
            <Button
              size="xs"
              radius="md"
              variant="subtle"
              color="gray"
              leftSection={<IconLifebuoy size={14} />}
              component="a"
              href={`mailto:${SUPPORT_EMAIL}?subject=${supportSubject}`}
              data-testid="build-failure-support"
            >
              {t('actions.contactSupport')}
            </Button>
          </>
        )}
      </Group>
    </div>
  );
}
