'use client';

import { Button, CopyButton, Group, Text } from '@mantine/core';
import { IconCheck, IconCopy } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import { GlassCard } from './GlassCard';

interface Props {
  shareUrl: string;
}

export function ShareCard({ shareUrl }: Props) {
  const t = useTranslations('settings.referrals.panel');
  const encodedUrl = encodeURIComponent(shareUrl);

  return (
    <GlassCard>
      <Text size="sm" fw={600} mb="sm">{t('share.title')}</Text>
      <Group gap="xs" mb="sm" wrap="wrap">
        <CopyButton value={shareUrl}>
          {({ copied, copy }) => (
            <Button
              variant="light"
              size="xs"
              leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              onClick={copy}
              color={copied ? 'teal' : 'blue'}
              aria-label={t('copy.copyReferralLink')}
            >
              {copied ? t('copy.copied') : t('copy.copyReferralLink')}
            </Button>
          )}
        </CopyButton>
        <Button
          variant="light"
          size="xs"
          color="blue"
          component="a"
          target="_blank"
          rel="noreferrer"
          href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(t('share.xText'))}&url=${encodedUrl}`}
        >
          {t('share.onX')}
        </Button>
        <Button
          variant="light"
          size="xs"
          color="blue"
          component="a"
          target="_blank"
          rel="noreferrer"
          href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`}
        >
          {t('share.onLinkedIn')}
        </Button>
        <Button
          variant="light"
          size="xs"
          color="indigo"
          component="a"
          target="_blank"
          rel="noreferrer"
          href={`https://reddit.com/submit?url=${encodedUrl}&title=${encodeURIComponent(t('share.redditTitle'))}`}
        >
          {t('share.onReddit')}
        </Button>
      </Group>
      <Text size="10px" c="dimmed">{t('share.helper')}</Text>
    </GlassCard>
  );
}
