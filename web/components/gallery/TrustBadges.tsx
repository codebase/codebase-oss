'use client';

/**
 * Q-48: Gallery trust badges.
 *
 * Rendered on each gallery card + the detail page. Signals are sourced
 * from the publish record (see web/backend/services/galleryService.js
 * + convex/gallery.ts): SAST-clean derives from the Q-22 scan result,
 * scaffold-known from the project metadata, publisher-verified from
 * the identity system.
 */
import { Badge, Group, Tooltip } from '@mantine/core';
import {
  IconShieldCheck,
  IconCircleCheck,
  IconCode,
  IconTemplate,
} from '@tabler/icons-react';
import { useTranslations } from 'next-intl';

export interface TrustSignals {
  sastClean?: boolean;
  scaffoldId?: string;
  publisherVerified?: boolean;
}

/**
 * Every gallery entry is published from a source snapshot that "Use as
 * Template" clones in full, so the source badge is a property of the
 * gallery, not a per-project signal: it is always shown.
 */
export function SourceIncludedBadge({ size = 'xs' }: { size?: 'xs' | 'sm' }) {
  const t = useTranslations('gallery.trustBadges');
  return (
    <Tooltip label={t('sourceTooltip')} withArrow>
      <Badge
        size={size}
        variant="light"
        color="violet"
        leftSection={<IconCode size={10} />}
        data-testid="trust-badge-source"
      >
        {t('source')}
      </Badge>
    </Tooltip>
  );
}

export function TrustBadges({
  sastClean,
  scaffoldId,
  publisherVerified,
  size = 'xs',
}: TrustSignals & { size?: 'xs' | 'sm' }) {
  const t = useTranslations('gallery.trustBadges');
  const badges: Array<{ key: string; node: React.ReactNode }> = [
    { key: 'source', node: <SourceIncludedBadge key="source" size={size} /> },
  ];

  if (sastClean) {
    badges.push({
      key: 'sast',
      node: (
        <Tooltip
          key="sast"
          label={t('sastTooltip')}
          withArrow
        >
          <Badge
            size={size}
            variant="light"
            color="green"
            leftSection={<IconShieldCheck size={10} />}
            data-testid="trust-badge-sast"
          >
            {t('sast')}
          </Badge>
        </Tooltip>
      ),
    });
  }

  if (publisherVerified) {
    badges.push({
      key: 'publisher',
      node: (
        <Tooltip
          key="publisher"
          label={t('publisherTooltip')}
          withArrow
        >
          <Badge
            size={size}
            variant="light"
            color="blue"
            leftSection={<IconCircleCheck size={10} />}
            data-testid="trust-badge-publisher"
          >
            {t('publisher')}
          </Badge>
        </Tooltip>
      ),
    });
  }

  if (scaffoldId) {
    badges.push({
      key: 'scaffold',
      node: (
        <Tooltip
          key="scaffold"
          label={t('scaffoldTooltip', { scaffold: scaffoldId })}
          withArrow
        >
          <Badge
            size={size}
            variant="light"
            color="gray"
            leftSection={<IconTemplate size={10} />}
            data-testid="trust-badge-scaffold"
          >
            {t('scaffold')}
          </Badge>
        </Tooltip>
      ),
    });
  }

  return (
    <Group gap={4} data-testid="trust-badges">
      {badges.map((b) => b.node)}
    </Group>
  );
}
