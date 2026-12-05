'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ActionIcon,
  Button,
  CopyButton,
  Group,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { IconCheck, IconCopy, IconEdit, IconShare } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { GlassCard } from './GlassCard';
import { ErrorState } from './ErrorState';
import { useClaimCode, useReferralStats } from './useReferrals';

const CODE_FORMAT = /^[a-z0-9][a-z0-9-]{2,23}$/;

interface Props {
  userId: string;
  stats: ReturnType<typeof useReferralStats>;
  shareUrl: string;
}

export function ReferralCodeCard({ userId, stats, shareUrl }: Props) {
  const t = useTranslations('settings.referrals.panel');
  const claim = useClaimCode(userId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraft('');
      setValidationError(null);
      claim.reset();
    }
  }, [editing, claim]);

  const code = stats.data?.code ?? null;
  const showForm = !code || editing;

  const errorMessage = useMemo(() => {
    if (validationError) return validationError;
    if (claim.error instanceof Error) return claim.error.message;
    return null;
  }, [claim.error, validationError]);

  const handleSubmit = () => {
    setValidationError(null);
    const trimmed = draft.trim();
    if (trimmed && !CODE_FORMAT.test(trimmed)) {
      setValidationError(t('code.invalidFormat'));
      return;
    }
    claim.mutate(trimmed || undefined, {
      onSuccess: () => {
        setEditing(false);
        setDraft('');
      },
    });
  };

  const handleNavShare = async () => {
    if (!shareUrl || typeof navigator === 'undefined' || !('share' in navigator)) return;
    try {
      await navigator.share({ title: t('share.navigatorTitle'), url: shareUrl });
    } catch {
      // user cancelled the share dialog
    }
  };

  if (stats.isLoading) {
    return (
      <GlassCard>
        <Skeleton height={28} width={140} mb="xs" />
        <Skeleton height={40} />
      </GlassCard>
    );
  }

  if (stats.isError) {
    return (
      <GlassCard>
        <ErrorState
          message={stats.error instanceof Error ? stats.error.message : undefined}
          onRetry={() => stats.refetch()}
        />
      </GlassCard>
    );
  }

  const canNativeShare = typeof navigator !== 'undefined' && 'share' in navigator;

  return (
    <GlassCard>
      {code && !showForm ? (
        <Stack gap="sm">
          <div>
            <Text size="xs" c="dimmed" tt="uppercase" fw={600}>
              {t('code.currentLabel')}
            </Text>
            <Group gap="xs" mt={4} wrap="wrap">
              <Text size="xl" fw={700} ff="monospace">{code}</Text>
              <CopyButton value={shareUrl}>
                {({ copied, copy }) => (
                  <Tooltip label={copied ? t('copy.copied') : t('copy.copyLink')}>
                    <ActionIcon
                      variant="subtle"
                      color={copied ? 'teal' : 'gray'}
                      onClick={copy}
                      aria-label={t('copy.copyLink')}
                    >
                      {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                    </ActionIcon>
                  </Tooltip>
                )}
              </CopyButton>
              <Tooltip label={t('copy.editCode')}>
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  onClick={() => {
                    setEditing(true);
                    setDraft(code);
                  }}
                  aria-label={t('copy.editCode')}
                >
                  <IconEdit size={16} />
                </ActionIcon>
              </Tooltip>
              {canNativeShare && (
                <Tooltip label={t('share.share')}>
                  <ActionIcon
                    variant="subtle"
                    color="gray"
                    onClick={handleNavShare}
                    aria-label={t('share.share')}
                  >
                    <IconShare size={16} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
            <Text size="xs" c="dimmed" mt={4} style={{ wordBreak: 'break-all' }}>
              {shareUrl}
            </Text>
          </div>
        </Stack>
      ) : (
        <Stack gap="sm">
          <Text size="sm" fw={500}>
            {code ? t('code.changeTitle') : t('code.generateTitle')}
          </Text>
          <Group align="flex-start" wrap="wrap">
            <TextInput
              placeholder="yourname-12345"
              description={t('code.formatDescription')}
              value={draft}
              onChange={(e) => {
                setValidationError(null);
                setDraft(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
              }}
              error={errorMessage}
              style={{ flex: 1, minWidth: 200 }}
              maxLength={24}
              aria-label={t('code.generateTitle')}
            />
            <Button
              onClick={handleSubmit}
              loading={claim.isPending}
              style={{ height: 36, marginTop: 22 }}
            >
              {draft ? t('code.claim') : t('code.autoGenerate')}
            </Button>
            {editing && (
              <Button
                variant="subtle"
                onClick={() => setEditing(false)}
                style={{ height: 36, marginTop: 22 }}
                disabled={claim.isPending}
              >
                {t('code.cancel')}
              </Button>
            )}
          </Group>
        </Stack>
      )}
    </GlassCard>
  );
}
