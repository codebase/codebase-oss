'use client';

import { useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Card,
  Container,
  Group,
  Skeleton,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowLeft,
  IconCalendar,
  IconEye,
  IconGitFork,
  IconRocket,
  IconUser,
} from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { trpc } from '@/lib/trpc';
import { CatalogCard } from '@/components/ui/CatalogCard';
import { SourceIncludedBadge } from '@/components/gallery/TrustBadges';
import { GalleryProjectMetadata, getGalleryPreviewUrl } from '@/lib/gallery';
import { galleryFrameSandbox } from '@/lib/previewOrigin';
import { accentForId } from './accent';

interface GalleryDetailClientProps {
  projectId: string;
  initialProject: GalleryProjectMetadata | null;
}

function formatPublishedAt(value?: number): string | null {
  if (!value) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

export function GalleryDetailClient({ projectId, initialProject }: GalleryDetailClientProps) {
  const router = useRouter();
  const t = useTranslations('gallery.detail');
  const [forking, setForking] = useState(false);

  // The server wrapper fetches metadata without mutating counters.
  // Keep the existing client query so the canonical detail view still
  // records a single view and stays live after hydration.
  const { data: liveProject, isLoading } = trpc.gallery.get.useQuery(
    { id: projectId },
    { enabled: !!projectId },
  );

  const project = liveProject ?? initialProject;
  const loading = isLoading && !project;

  const forkMutation = trpc.gallery.fork.useMutation();

  const handleUseTemplate = async () => {
    let userId: string | null = null;
    try {
      const res = await fetch('/api/auth/session');
      const session = await res.json();
      userId = session?.user?.id || session?.user?.email || null;
      if (!userId) {
        router.push(`/sign-in?redirect=/gallery/${projectId}`);
        return;
      }
    } catch {
      router.push(`/sign-in?redirect=/gallery/${projectId}`);
      return;
    }

    setForking(true);
    try {
      const data = await forkMutation.mutateAsync({ projectId });
      router.push(`/workspace?session=${data.sessionId}`);
    } catch (err) {
      notifications.show({
        title: t('notifications.forkFailedTitle'),
        message: err instanceof Error ? err.message : t('notifications.unknownError'),
        color: 'red',
      });
    } finally {
      setForking(false);
    }
  };

  if (loading) {
    return (
      <Container size="xl" py="xl">
        <Stack gap="lg">
          <Group justify="space-between">
            <Stack gap={8} style={{ flex: 1 }}>
              <Skeleton height={30} width="40%" />
              <Skeleton height={16} width="25%" />
            </Stack>
            <Skeleton height={36} width={160} radius="md" />
          </Group>
          <Group gap={6}>
            <Skeleton height={22} width={60} radius="sm" />
            <Skeleton height={22} width={80} radius="sm" />
            <Skeleton height={22} width={50} radius="sm" />
          </Group>
          <Skeleton height={420} radius={14} />
        </Stack>
      </Container>
    );
  }

  if (!project) {
    return (
      <Container size="md" py="xl">
        <Card withBorder padding="xl" radius="md" style={{ borderStyle: 'dashed' }}>
          <Stack align="center" gap="md">
            <Title order={3}>{t('notFound.title')}</Title>
            <Button component={Link} href="/gallery" variant="light" leftSection={<IconArrowLeft size={14} />}>
              {t('actions.backToGallery')}
            </Button>
          </Stack>
        </Card>
      </Container>
    );
  }

  const previewUrl = getGalleryPreviewUrl(projectId);
  const publishedLabel = formatPublishedAt(project.publishedAt);

  return (
    <Container size="xl" py="xl">
      <Stack gap="lg">
        <Button
          component={Link}
          href="/gallery"
          variant="subtle"
          color="gray"
          size="compact-sm"
          leftSection={<IconArrowLeft size={14} />}
          style={{ alignSelf: 'flex-start' }}
        >
          {t('actions.gallery')}
        </Button>

        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={8} style={{ flex: 1, minWidth: 280 }}>
            <Title order={1}>{project.title}</Title>
            {project.description ? (
              <Text c="dimmed" maw={720}>
                {project.description}
              </Text>
            ) : null}
            <Group gap="xs" mt={2} wrap="wrap">
              {(project.tags || []).map((tag: string) => (
                <Badge key={tag} variant="default" size="xs" radius="sm" tt="none">{tag}</Badge>
              ))}
              {project.model ? <Badge size="xs" variant="dot" color="gray" tt="none">{project.model}</Badge> : null}
              <Group gap={4}>
                <IconEye size={13} style={{ opacity: 0.5 }} />
                <Text size="xs" c="dimmed">{project.viewCount ?? 0}</Text>
              </Group>
              <Group gap={4}>
                <IconGitFork size={13} style={{ opacity: 0.5 }} />
                <Text size="xs" c="dimmed">{project.forkCount ?? 0}</Text>
              </Group>
            </Group>
            <Group gap="xs" wrap="wrap" mt={2}>
                <SourceIncludedBadge />
                {publishedLabel ? (
                  <Badge size="xs" variant="outline" color="gray" radius="sm" tt="none" leftSection={<IconCalendar size={10} />}>
                    {publishedLabel}
                  </Badge>
                ) : null}
                {project.userId ? (
                  <Badge
                    size="xs"
                    radius="sm"
                    tt="none"
                    variant={project.publisherVerified ? 'light' : 'outline'}
                    color={project.publisherVerified ? 'green' : 'gray'}
                    leftSection={<IconUser size={10} />}
                  >
                    {project.userId}
                  </Badge>
                ) : null}
            </Group>
          </Stack>

          <Button
            radius="md"
            leftSection={<IconRocket size={16} />}
            loading={forking}
            onClick={handleUseTemplate}
            style={{ background: 'linear-gradient(135deg, #3b82f6, #2563eb)', boxShadow: '0 8px 22px rgba(37,99,235,0.28)' }}
          >
            {t('actions.useAsTemplate')}
          </Button>
        </Group>

        <CatalogCard accent={accentForId(projectId)} interactive={false} padding={0}>
          <Box
            style={{
              width: '100%',
              height: 'calc(100vh - 300px)',
              minHeight: 420,
              overflow: 'hidden',
              backgroundColor: '#fff',
            }}
          >
            <iframe
              src={previewUrl}
              title={project.title}
              style={{
                width: '100%',
                height: '100%',
                border: 'none',
                display: 'block',
              }}
              /* allow-same-origin only once the snapshot is on its own gallery
                 origin (NEXT_PUBLIC_PREVIEW_DOMAIN). Served from our own host
                 it would be same-origin with us and could fetch
                 /api/convex-token as the viewer (bd code-fx7c). */
              sandbox={galleryFrameSandbox(previewUrl)}
            />
          </Box>
        </CatalogCard>
      </Stack>
    </Container>
  );
}
