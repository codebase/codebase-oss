'use client';

import { useState, useMemo } from 'react';
import {
  Box,
  Chip,
  Container,
  Title,
  Text,
  SimpleGrid,
  Stack,
  Center,
  Button,
  Group,
  TextInput,
  SegmentedControl,
  Select,
  ActionIcon,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconSearch, IconSparkles, IconRocket, IconFilter, IconTemplate } from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { useBreakpoint } from '@/lib/hooks';
import { useSharedTags } from '@/lib/sharedTags';
import { ProjectCard } from '@/components/gallery/ProjectCard';
import { ProjectCardSkeleton } from '@/components/gallery/ProjectCardSkeleton';
import { trpc } from '@/lib/trpc';

import { getBackendHttpBase } from '@/lib/backend';

/** Sentinel for the "no tag filter" Chip — Chip.Group needs a real value. */
const ALL_TAGS = '__all__';

export default function GalleryPage() {
  const { isMobile } = useBreakpoint();
  const router = useRouter();
  const t = useTranslations('gallery');
  const navT = useTranslations('marketing.nav');
  const locale = useLocale();

  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [sort, setSort] = useState('recent');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const PAGE_SIZE = 24;
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const forkMutation = trpc.gallery.fork.useMutation();

  // Convex live query — fetch one extra to detect "has more"
  const convexProjects = useQuery(api.gallery.list, {
    limit: visibleLimit + 1,
    search: search || undefined,
    sort: sort || undefined,
    tag: activeTag || undefined,
  });

  const numberFormatter = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const sortOptions = useMemo(() => [
    { value: 'recent', label: t('sort.recent') },
    { value: 'views', label: t('sort.views') },
    { value: 'forks', label: t('sort.forks') },
  ], [t]);

  const loading = convexProjects === undefined;
  const hasMore = (convexProjects?.length ?? 0) > visibleLimit;
  const projects = useMemo(
    () => (convexProjects ?? []).slice(0, visibleLimit),
    [convexProjects, visibleLimit],
  );

  const sharedTags = useSharedTags();

  // Union of project tags and the shared cross-feature taxonomy
  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const p of projects) {
      for (const t of p.tags || []) tagSet.add(t.toLowerCase());
    }
    for (const t of sharedTags) tagSet.add(t.toLowerCase());
    return Array.from(tagSet).sort();
  }, [projects, sharedTags]);

  const handleSearch = () => {
    setSearch(searchInput);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleTagChange = (value: string) => {
    setActiveTag(value && value !== ALL_TAGS ? value : null);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleUseTemplate = async (projectId: string) => {
    let userId: string | null = null;
    try {
      const res = await fetch('/api/auth/session');
      const session = await res.json();
      userId = session?.user?.id || session?.user?.email || null;
    } catch {
      router.push(`/sign-in?redirect=/gallery/${projectId}`);
      return;
    }
    if (!userId) {
      router.push(`/sign-in?redirect=/gallery/${projectId}`);
      return;
    }
    try {
      const data = await forkMutation.mutateAsync({ projectId });
      router.push(`/workspace?session=${data.sessionId}`);
    } catch (err) {
      notifications.show({
        title: t('notifications.forkFailedTitle'),
        message: err instanceof Error ? err.message : t('notifications.unknownError'),
        color: 'red',
      });
    }
  };

  const backendBase = getBackendHttpBase();

  return (
    <>
      <Container size="xl" py="xl" px={isMobile ? 'sm' : undefined}>
        <Stack gap="xl">
          {/* Header */}
          <Box>
            <Title order={1}>{t('hero.title')}</Title>
            <Text c="dimmed" mt="xs" maw={720}>
              {t('hero.subtitle')}
            </Text>
          </Box>

          {/* Controls */}
          <Stack gap="md">
            <Group justify="space-between" wrap="wrap" gap="md">
              <SegmentedControl
                size="sm"
                fullWidth={isMobile}
                value={sort}
                onChange={(v) => { setSort(v); setVisibleLimit(PAGE_SIZE); }}
                data={sortOptions}
                aria-label={t('sort.aria')}
                style={isMobile ? { flex: '1 1 100%' } : undefined}
              />
              <Group gap="sm" wrap="nowrap" style={isMobile ? { flex: '1 1 100%' } : undefined}>
                <TextInput
                  placeholder={t('search.placeholder')}
                  aria-label={t('search.aria')}
                  leftSection={<IconSearch size={16} />}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSearch();
                  }}
                  w={isMobile ? undefined : 320}
                  style={isMobile ? { flex: 1 } : undefined}
                />
                {isMobile && (
                  <ActionIcon
                    size="lg"
                    variant={activeTag ? 'filled' : 'default'}
                    color={activeTag ? 'blue' : 'gray'}
                    onClick={() => setMobileFilterOpen((v) => !v)}
                    aria-label={t('filters.openAria')}
                  >
                    <IconFilter size={18} />
                  </ActionIcon>
                )}
              </Group>
            </Group>

            {/* Tag filter — chip row on desktop, autocomplete on mobile (collapsible) */}
            {isMobile ? (
              mobileFilterOpen && (
                <Select
                  placeholder={t('filters.tagPlaceholder')}
                  data={[{ value: ALL_TAGS, label: t('filters.allProjects') }, ...allTags.map((tag) => ({ value: tag, label: tag }))]}
                  value={activeTag ?? ALL_TAGS}
                  onChange={(v) => handleTagChange(v ?? ALL_TAGS)}
                  searchable
                  clearable={!!activeTag}
                  size="sm"
                  leftSection={<IconFilter size={14} />}
                />
              )
            ) : (
              <Chip.Group
                multiple={false}
                value={activeTag ?? ALL_TAGS}
                onChange={(v) => handleTagChange(v as string)}
              >
                <Group gap={6} wrap="wrap" role="group" aria-label={t('filters.groupAria')}>
                  <Chip value={ALL_TAGS} size="xs" radius="sm" variant="light">
                    {t('filters.all')}
                  </Chip>
                  {allTags.slice(0, 12).map((tag) => (
                    <Chip key={tag} value={tag} size="xs" radius="sm" variant="light">
                      {tag}
                    </Chip>
                  ))}
                </Group>
              </Chip.Group>
            )}

            {/* Results count */}
            {!loading && (
              <Text size="xs" c="dimmed">
                {t('results.count', {
                  count: projects.length,
                  countLabel: t('results.project', { count: projects.length }),
                  formattedCount: numberFormatter.format(projects.length),
                })}
                {activeTag ? ` ${t('results.tagged', { tag: activeTag })}` : ''}
                {search ? ` ${t('results.matching', { search })}` : ''}
              </Text>
            )}
          </Stack>

          {/* Grid */}
          {loading ? (
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
              {Array.from({ length: 6 }).map((_, i) => (
                <ProjectCardSkeleton key={i} />
              ))}
            </SimpleGrid>
          ) : projects.length === 0 ? (
            /* Deliberately not on a Card: the raised surface lifts the
               background enough that `dimmed` body copy fails WCAG AA
               contrast, and /skills states emptiness the same flat way. */
            <Box py={64}>
              <Stack align="center" gap="sm">
                <IconSparkles size={40} style={{ opacity: 0.35 }} />
                <Text fw={600}>
                  {search || activeTag ? t('empty.filteredTitle') : t('empty.title')}
                </Text>
                <Text size="sm" c="dimmed" ta="center" maw={420}>
                  {search || activeTag
                    ? t('empty.filteredDescription')
                    : t('empty.description')}
                </Text>
                <Group gap="xs" mt="xs">
                  {(search || activeTag) && (
                    <Button
                      variant="subtle"
                      size="xs"
                      onClick={() => {
                        setSearch('');
                        setSearchInput('');
                        setActiveTag(null);
                        setVisibleLimit(PAGE_SIZE);
                      }}
                    >
                      {t('actions.clearFilters')}
                    </Button>
                  )}
                  <Button
                    variant="light"
                    size="xs"
                    leftSection={<IconRocket size={14} />}
                    onClick={() => router.push('/workspace')}
                  >
                    {t('actions.buildSomething')}
                  </Button>
                  {!search && !activeTag && (
                    <Button
                      component={Link}
                      href="/templates"
                      variant="subtle"
                      size="xs"
                      leftSection={<IconTemplate size={14} />}
                    >
                      {navT('community.templates')}
                    </Button>
                  )}
                </Group>
              </Stack>
            </Box>
          ) : (
            <>
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="lg">
                {projects.map((p) => (
                  <ProjectCard
                    key={p._id}
                    id={p.projectId}
                    title={p.title}
                    description={p.description}
                    tags={p.tags || []}
                    model={p.model || undefined}
                    provider={p.provider || undefined}
                    viewCount={p.viewCount ?? 0}
                    forkCount={p.forkCount ?? 0}
                    sastClean={p.sastClean ?? undefined}
                    scaffoldId={p.scaffoldId ?? undefined}
                    publisherVerified={p.publisherVerified ?? undefined}
                    previewBaseUrl={backendBase.endsWith('/api') ? backendBase : `${backendBase}/api`}
                    onUseTemplate={handleUseTemplate}
                  />
                ))}
              </SimpleGrid>
              {hasMore && (
                <Center>
                  <Button
                    variant="default"
                    radius="md"
                    onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                  >
                    {t('actions.loadMore')}
                  </Button>
                </Center>
              )}
            </>
          )}
        </Stack>
      </Container>
    </>
  );
}
