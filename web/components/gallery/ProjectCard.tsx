'use client';

import {
  Text,
  Group,
  Badge,
  Button,
  Box,
  Stack,
} from '@mantine/core';
import { IconEye, IconGitFork, IconRocket } from '@tabler/icons-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { CatalogCard } from '@/components/ui/CatalogCard';
import { galleryFrameSandbox, galleryPreviewUrl } from '@/lib/previewOrigin';
import { accentForId } from './accent';
import { TrustBadges } from './TrustBadges';

interface ProjectCardProps {
  id: string;
  title: string;
  description: string;
  tags: string[];
  model?: string;
  provider?: string;
  viewCount: number;
  forkCount: number;
  previewBaseUrl: string;
  // Q-48 trust signals — optional to tolerate legacy publish records
  sastClean?: boolean;
  scaffoldId?: string;
  publisherVerified?: boolean;
  onUseTemplate: (id: string) => void;
}

export function ProjectCard({
  id,
  title,
  description,
  tags,
  model,
  viewCount,
  forkCount,
  previewBaseUrl,
  sastClean,
  scaffoldId,
  publisherVerified,
  onUseTemplate,
}: ProjectCardProps) {
  const t = useTranslations('gallery.card');
  const accent = accentForId(id);

  return (
    <CatalogCard accent={accent} padding={0}>
      {/* Iframe thumbnail — bleeds to the card edges, so the card owns the
          padding below it rather than CatalogCard's default inset. */}
      <Box
        style={{
          width: '100%',
          height: 180,
          overflow: 'hidden',
          position: 'relative',
          borderBottom: '1px solid light-dark(rgba(15,23,42,0.07), rgba(255,255,255,0.06))',
          backgroundColor: 'light-dark(#e4e7ed, #0c0c14)',
          backgroundImage:
            'light-dark(linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.5) 50%, transparent 100%), linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.03) 50%, transparent 100%))',
          backgroundSize: '200% 100%',
          animation: 'shimmer 1.8s ease-in-out infinite',
        }}
      >
        <iframe
          src={galleryPreviewUrl(id, previewBaseUrl)}
          title={title}
          loading="lazy"
          /* 400% + scale(0.25) instead of a fixed 1280x720: the thumbnail fills
             the card at any column width (a fixed size left a dead strip once
             the grid widened) while the framed page still lays out against a
             desktop-width viewport rather than a phone one. */
          style={{
            width: '400%',
            height: '400%',
            border: 'none',
            transform: 'scale(0.25)',
            transformOrigin: 'top left',
            pointerEvents: 'none',
          }}
          /* allow-same-origin only when the snapshot is on its own gallery
             origin; on our own host it would be same-origin with the
             workspace and able to read /api/convex-token with the viewer's
             cookies (bd code-fx7c). */
          sandbox={galleryFrameSandbox(galleryPreviewUrl(id, previewBaseUrl))}
          tabIndex={-1}
        />
        {/* Fades the thumbnail into the card body so the seam reads as one
            surface instead of a pasted screenshot. */}
        <Box
          aria-hidden
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            background:
              'light-dark(linear-gradient(180deg, transparent 80%, rgba(246,248,252,0.6) 100%), linear-gradient(180deg, transparent 78%, rgba(13,15,23,0.55) 100%))',
          }}
        />
        {/* Clickable overlay */}
        <Link
          href={`/gallery/${id}`}
          aria-label={title}
          style={{
            position: 'absolute',
            inset: 0,
            cursor: 'pointer',
          }}
        />
      </Box>

      <Stack gap="sm" p="md" style={{ flex: 1 }}>
        <Link href={`/gallery/${id}`} style={{ color: 'inherit', textDecoration: 'none' }}>
          <Stack gap={6}>
            <Text fw={650} fz="md" lineClamp={1} style={{ lineHeight: 1.25 }}>{title}</Text>
            {description && (
              <Text size="sm" c="dimmed" lineClamp={2} style={{ lineHeight: 1.55, minHeight: 40 }}>
                {description}
              </Text>
            )}
          </Stack>
        </Link>

        {/* Q-48: Trust badges above tags so they don't get overwhelmed */}
        <TrustBadges
          sastClean={sastClean}
          scaffoldId={scaffoldId}
          publisherVerified={publisherVerified}
        />

        {tags.length > 0 && (
          <Group gap={6} wrap="wrap">
            {tags.slice(0, 3).map((tag) => (
              <Badge key={tag} variant="default" size="xs" radius="sm" tt="none">{tag}</Badge>
            ))}
          </Group>
        )}

        <Group gap="sm" mt="auto" pt={4} justify="space-between" wrap="nowrap">
          <Group gap={10} wrap="nowrap">
            <Group gap={4} wrap="nowrap">
              <IconEye size={13} style={{ opacity: 0.5 }} />
              <Text size="xs" c="dimmed">{viewCount}</Text>
            </Group>
            <Group gap={4} wrap="nowrap">
              <IconGitFork size={13} style={{ opacity: 0.5 }} />
              <Text size="xs" c="dimmed">{forkCount}</Text>
            </Group>
          </Group>
          {model && (
            <Badge size="xs" variant="dot" color="gray" tt="none" style={{ maxWidth: 140 }}>
              {model}
            </Badge>
          )}
        </Group>

        <Button
          fullWidth
          size="xs"
          radius="md"
          variant="light"
          color="blue"
          leftSection={<IconRocket size={14} />}
          onClick={(e) => {
            e.stopPropagation();
            onUseTemplate(id);
          }}
        >
          {t('useAsTemplate')}
        </Button>
      </Stack>
    </CatalogCard>
  );
}
