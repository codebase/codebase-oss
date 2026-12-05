'use client';

/**
 * Q-48: Gallery card skeleton loader.
 *
 * Rendered while the Convex query is loading instead of a bare spinner.
 * Shape mirrors ProjectCard so the layout doesn't shift on resolve.
 */
import { Skeleton, Stack, Group, Box } from '@mantine/core';
import { CatalogCard } from '@/components/ui/CatalogCard';

export function ProjectCardSkeleton() {
  return (
    <CatalogCard padding={0} interactive={false}>
      <Box data-testid="project-card-skeleton">
        <Skeleton height={180} radius={0} />
        <Stack gap="sm" p="md">
          <Skeleton height={16} width="70%" />
          <Skeleton height={11} />
          <Skeleton height={11} width="85%" />
          <Group gap={6}>
            <Skeleton height={18} width={70} radius="sm" />
            <Skeleton height={18} width={90} radius="sm" />
          </Group>
          <Group gap={10} justify="space-between">
            <Skeleton height={14} width={70} radius="xl" />
            <Skeleton height={14} width={60} radius="xl" />
          </Group>
          <Skeleton height={28} radius="md" />
        </Stack>
      </Box>
    </CatalogCard>
  );
}
