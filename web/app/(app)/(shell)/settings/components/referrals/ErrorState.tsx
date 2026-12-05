'use client';

import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconRefresh } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';

interface ErrorStateProps {
  message?: string;
  onRetry?: () => void;
  variant?: 'card' | 'inline';
}

function formatReferralError(message?: string): string | undefined {
  if (!message) return undefined;
  const normalized = message.trim().toLowerCase();

  if (normalized === 'missing_auth' || normalized === 'unauthorized' || normalized === 'http 401') {
    return 'Your referral session could not be verified. Refresh the page or sign in again to reload this dashboard.';
  }

  if (normalized === 'referrals_unavailable' || normalized === 'http 503') {
    return 'Referral data is temporarily unavailable. Your links and rewards are safe; try again in a moment.';
  }

  if (/^[a-z0-9_]+$/.test(normalized)) {
    return 'Referral data could not be loaded right now. Try again in a moment.';
  }

  return message;
}

export function ErrorState({ message, onRetry, variant = 'card' }: ErrorStateProps) {
  const t = useTranslations('settings.referrals.panel.errors');
  const displayMessage = formatReferralError(message);

  if (variant === 'inline') {
    return (
      <Group justify="space-between" wrap="nowrap">
        <Text size="xs" c="red">{displayMessage ?? t('genericTitle')}</Text>
        {onRetry && (
          <Button
            variant="subtle"
            size="compact-xs"
            leftSection={<IconRefresh size={12} />}
            onClick={onRetry}
          >
            {t('retry')}
          </Button>
        )}
      </Group>
    );
  }

  return (
    <Alert icon={<IconAlertCircle size={16} />} color="red" variant="light">
      <Stack gap="xs">
        <Text size="sm" fw={500}>{t('genericTitle')}</Text>
        {displayMessage && <Text size="xs" c="dimmed">{displayMessage}</Text>}
        {onRetry && (
          <Button
            size="xs"
            variant="light"
            color="red"
            leftSection={<IconRefresh size={14} />}
            onClick={onRetry}
            style={{ alignSelf: 'flex-start' }}
          >
            {t('retry')}
          </Button>
        )}
      </Stack>
    </Alert>
  );
}
