'use client';

import {
  Title,
  Text,
  Group,
  Button,
  TextInput,
  SimpleGrid,
  Box,
  Skeleton,
  SegmentedControl,
  Select,
  Drawer,
  ActionIcon,
  useMantineColorScheme,
} from '@mantine/core';
import {
  IconPlus,
  IconSearch,
  IconFolder,
  IconLayoutGrid,
  IconList,
  IconSortAscending,
  IconStar,
  IconClock,
  IconChevronDown,
  IconApps,
} from '@tabler/icons-react';
import { useState, useMemo, useEffect } from 'react';
import { useBreakpoint } from '@/lib/hooks';
import { useWaitTimeout } from '@/lib/hooks/useWaitTimeout';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useSession } from 'next-auth/react';
import { useQuery, useMutation, useConvexAuth } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { FolderTree } from '@/components/projects/FolderTree';
import { ProjectCard } from '@/components/projects/ProjectCard';
import { ProjectRow } from '@/components/projects/ProjectRow';
import { CreateFolderModal } from '@/components/projects/CreateFolderModal';
import { getOrCreateAnonId } from '@/app/(app)/workspace/utils';

type SortField = 'updatedAt' | 'createdAt' | 'name' | 'status';
type ViewMode = 'cards' | 'table';
type VisibilityFilter = 'all' | 'private' | 'public';

/** Past this, a skeleton stops meaning "loading" and starts meaning "stuck". */
const PROJECTS_LOAD_TIMEOUT_MS = 10_000;

interface FolderNode {
  id: string;
  name: string;
  parentId?: string;
  children: FolderNode[];
  isSystem?: boolean;
  projectCount: number;
}

// ─── Collapsible Section Header ─────────────────────────────────────
function CollapsibleHeader({
  icon,
  title,
  count,
  collapsed,
  onToggle,
  isDark,
  extra,
}: {
  icon: React.ReactNode;
  title: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  isDark: boolean;
  extra?: React.ReactNode;
}) {
  return (
    <Group
      gap={8}
      mb={collapsed ? 0 : 12}
      onClick={onToggle}
      style={{ cursor: 'pointer', userSelect: 'none' }}
    >
      <IconChevronDown
        size={14}
        style={{
          color: isDark ? '#555' : '#aaa',
          transform: collapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
          transition: 'transform 0.15s ease',
        }}
      />
      <span style={{ color: isDark ? '#666' : '#999', display: 'flex' }}>{icon}</span>
      <Text
        size="xs"
        fw={700}
        c={isDark ? '#888' : '#666'}
        style={{ textTransform: 'uppercase', letterSpacing: 1 }}
      >
        {title}
      </Text>
      <Text size="xs" c="dimmed" style={{ opacity: 0.5 }}>
        {count}
      </Text>
      {extra && (
        <Box style={{ marginLeft: 'auto' }} onClick={(e: React.MouseEvent) => e.stopPropagation()}>
          {extra}
        </Box>
      )}
    </Group>
  );
}

// ─── Table Header ───────────────────────────────────────────────────
function TableHeader({ isDark }: { isDark: boolean }) {
  const t = useTranslations('projects.table');
  const headerStyle: React.CSSProperties = {
    fontSize: 11,
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    color: isDark ? '#666' : '#999',
    padding: '8px 16px',
  };
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '2fr 100px 140px 140px 140px 60px 60px 40px',
        borderBottom: `1px solid ${isDark ? '#1a1630' : '#e5e5e5'}`,
        backgroundColor: isDark ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.02)',
        borderRadius: '8px 8px 0 0',
      }}
    >
      <span style={headerStyle}>{t('name')}</span>
      <span style={headerStyle}>{t('status')}</span>
      <span style={headerStyle}>{t('model')}</span>
      <span style={headerStyle}>{t('created')}</span>
      <span style={headerStyle}>{t('updated')}</span>
      <span style={{ ...headerStyle, textAlign: 'center' }}>{t('files')}</span>
      <span style={{ ...headerStyle, textAlign: 'center' }}>{t('builds')}</span>
      <span style={headerStyle}></span>
    </div>
  );
}

// ─── Projects Page ──────────────────────────────────────────────────
export default function ProjectsPage() {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const t = useTranslations('projects');
  const router = useRouter();
  const { data: authSession } = useSession();
  const USER_ID = authSession?.user?.id || authSession?.user?.email || getOrCreateAnonId();
  /** Null while signed out — USER_ID's anon fallback is not an identity. */
  const authedUserId = authSession?.user?.id || authSession?.user?.email || null;
  const { isAuthenticated: convexAuthed } = useConvexAuth();

  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('cards');
  const [sortField, setSortField] = useState<SortField>('updatedAt');
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>('all');
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [foldersDrawerOpen, setFoldersDrawerOpen] = useState(false);
  const { isMobile } = useBreakpoint();

  // Force cards view on mobile — table layout has 8 columns and won't fit.
  useEffect(() => {
    if (isMobile && viewMode === 'table') setViewMode('cards');
  }, [isMobile, viewMode]);

  // ─── Live Convex queries ──────────────────────────────────────────
  let convexProjects: Array<{
    projectId: string;
    uuid: string;
    name?: string;
    originalPrompt?: string;
    createdAt: number;
    updatedAt: number;
    visibility: 'private' | 'public' | 'unlisted';
    folderId?: string;
    status: string;
    model?: string;
    provider?: string;
    fileCount?: number;
    buildCount?: number;
    sessionId: string;
    isTemplate?: boolean;
  }> | undefined;

  let convexFolders: Array<{
    _id: string;
    name: string;
    parentId?: string;
    isSystem?: boolean;
    sortOrder?: number;
  }> | undefined;

  let convexFavorites: Array<{
    _id: string;
    targetType: string;
    targetId: string;
    label: string;
    createdAt: number;
  }> | undefined;

  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    convexProjects = useQuery(api.projects.listByUser, { userId: USER_ID }) ?? undefined;
    // eslint-disable-next-line react-hooks/rules-of-hooks
    convexFolders = useQuery(api.folders.list, { userId: USER_ID }) ?? undefined;
    // Favorites are identity-scoped and throw rather than returning empty, so
    // they wait for Convex's own auth — USER_ID falls back to an anon id, and a
    // NextAuth session lands before the Convex token does.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    convexFavorites = useQuery(
      api.favorites.list,
      convexAuthed && authedUserId ? { userId: authedUserId } : 'skip',
    ) ?? undefined;
  } catch {
    // Convex provider not available
  }

  const renameFolder = useMutation(api.folders.rename);
  const deleteFolder = useMutation(api.folders.remove);

  const isLive = convexProjects !== undefined;
  const loadTimedOut = useWaitTimeout(!isLive, PROJECTS_LOAD_TIMEOUT_MS);

  // ─── Favorites set ────────────────────────────────────────────────
  const favoritedIds = useMemo(() => {
    if (!convexFavorites) return new Set<string>();
    return new Set(
      convexFavorites
        .filter((f) => f.targetType === 'project')
        .map((f) => f.targetId)
    );
  }, [convexFavorites]);

  // ─── Map projects ─────────────────────────────────────────────────
  const projects = useMemo(() => {
    if (!convexProjects) return [];
    return convexProjects.map((p) => ({
      projectId: p.projectId,
      uuid: p.uuid,
      name: p.name || p.originalPrompt?.slice(0, 50) || t('page.untitled'),
      description: p.originalPrompt,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      visibility: p.visibility,
      folderId: p.folderId ?? null,
      status: p.status,
      model: p.model,
      provider: p.provider,
      fileCount: p.fileCount,
      buildCount: p.buildCount,
      sessionId: p.sessionId,
      isTemplate: p.isTemplate ?? false,
    }));
  }, [convexProjects, t]);

  const [favoritesCollapsed, setFavoritesCollapsed] = useState(false);
  const [recentCollapsed, setRecentCollapsed] = useState(false);
  const [recentShowAll, setRecentShowAll] = useState(false);
  const RECENT_LIMIT = 10;

  // ─── Derived lists ────────────────────────────────────────────────
  const allRecentProjects = useMemo(() => {
    return [...projects].sort((a, b) => b.updatedAt - a.updatedAt);
  }, [projects]);

  const recentProjects = useMemo(() => {
    if (recentShowAll) return allRecentProjects;
    return allRecentProjects.slice(0, RECENT_LIMIT);
  }, [allRecentProjects, recentShowAll]);

  const favoriteProjects = useMemo(() => {
    return projects.filter((p) => favoritedIds.has(p.projectId));
  }, [projects, favoritedIds]);

  const privateCount = useMemo(() => projects.filter((p) => p.visibility === 'private').length, [projects]);
  const publicCount = useMemo(() => projects.filter((p) => p.visibility === 'public').length, [projects]);

  // ─── Build folder tree ────────────────────────────────────────────
  const folderTree = useMemo(() => {
    if (!convexFolders) return [];
    const flat = convexFolders.map((f) => ({
      id: f._id,
      name: f.name,
      parentId: f.parentId,
      children: [] as FolderNode[],
      isSystem: f.isSystem,
      projectCount: projects.filter((p) => p.folderId === f._id).length,
    }));
    const map = new Map(flat.map((f) => [f.id, { ...f, children: [] as FolderNode[] }]));
    const roots: FolderNode[] = [];
    for (const f of map.values()) {
      if (f.parentId && map.has(f.parentId)) {
        map.get(f.parentId)!.children.push(f);
      } else {
        roots.push(f);
      }
    }
    return roots;
  }, [convexFolders, projects]);

  // ─── Filter & Sort ────────────────────────────────────────────────
  const filteredProjects = useMemo(() => {
    let result = projects;

    // Folder filter
    if (selectedFolder) {
      result = result.filter((p) => p.folderId === selectedFolder);
    }

    // Visibility filter
    if (visibilityFilter !== 'all') {
      result = result.filter((p) => p.visibility === visibilityFilter);
    }

    // Search filter
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description?.toLowerCase().includes(q) ||
          p.sessionId?.toLowerCase().includes(q)
      );
    }

    // Sort
    result = [...result].sort((a, b) => {
      switch (sortField) {
        case 'name':
          return a.name.localeCompare(b.name);
        case 'createdAt':
          return b.createdAt - a.createdAt;
        case 'status':
          return a.status.localeCompare(b.status);
        case 'updatedAt':
        default:
          return b.updatedAt - a.updatedAt;
      }
    });

    return result;
  }, [projects, selectedFolder, searchQuery, sortField, visibilityFilter]);

  const handleNewProject = () => router.push('/workspace');

  const handleRenameFolder = async (folderId: string, newName: string) => {
    try {
      await renameFolder({ id: folderId as Id<'folders'>, name: newName, userId: USER_ID });
    } catch (err) {
      console.error('Failed to rename folder:', err);
    }
  };

  const handleDeleteFolder = async (folderId: string) => {
    try {
      await deleteFolder({ id: folderId as Id<'folders'>, userId: USER_ID });
      if (selectedFolder === folderId) setSelectedFolder(null);
    } catch (err) {
      console.error('Failed to delete folder:', err);
    }
  };

  const folderTreePane = (
    <>
      <Text
        size="xs"
        c="dimmed"
        fw={700}
        mb={12}
        px={10}
        style={{ textTransform: 'uppercase', letterSpacing: 1 }}
      >
        {t('folders.title')}
      </Text>

      {isLive && (
        <Text size="10px" c="dimmed" px={10} mb={6} style={{ opacity: 0.4 }}>
          ● {t('folders.live')}
        </Text>
      )}

      <FolderTree
        folders={folderTree}
        selectedFolderId={selectedFolder}
        totalProjectCount={projects.length}
        onSelect={(id) => {
          setSelectedFolder(id);
          if (isMobile) setFoldersDrawerOpen(false);
        }}
        onCreateFolder={() => setCreateFolderOpen(true)}
        onRenameFolder={handleRenameFolder}
        onDeleteFolder={handleDeleteFolder}
      />
    </>
  );

  return (
    <>
      <Box
        style={{
          height: 'calc(100vh - 42px)',
          display: 'flex',
          backgroundColor: isDark ? '#060010' : '#eef0f4',
        }}
      >
        {/* Folder sidebar — desktop/tablet only */}
        {!isMobile && (
          <Box
            style={{
              width: 240,
              flexShrink: 0,
              borderRight: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`,
              backgroundColor: isDark ? '#050505' : '#eef0f4',
              padding: '20px 10px',
              overflowY: 'auto',
            }}
          >
            {folderTreePane}
          </Box>
        )}

        {/* Mobile folder drawer */}
        {isMobile && (
          <Drawer
            opened={foldersDrawerOpen}
            onClose={() => setFoldersDrawerOpen(false)}
            title={t('folders.title')}
            size="80%"
            padding="md"
            styles={{
              content: { backgroundColor: isDark ? '#050505' : '#eef0f4' },
              header: { backgroundColor: isDark ? '#050505' : '#eef0f4' },
            }}
          >
            {folderTreePane}
          </Drawer>
        )}

        {/* Main content */}
        <Box style={{ flex: 1, overflowY: 'auto', padding: isMobile ? '16px 14px' : '28px 36px', minWidth: 0 }}>
          {/* Header */}
          <Group justify="space-between" mb={isMobile ? 16 : 24} wrap="nowrap" gap={8}>
            <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
              {isMobile && (
                <ActionIcon
                  variant="subtle"
                  color="gray"
                  size="lg"
                  onClick={() => setFoldersDrawerOpen(true)}
                  aria-label={t('controls.openFolders')}
                >
                  <IconFolder size={18} />
                </ActionIcon>
              )}
              <div style={{ minWidth: 0 }}>
                <Title order={isMobile ? 3 : 2} fw={700} c={isDark ? '#fff' : '#000'} mb={2}>
                  {t('page.title')}
                </Title>
                <Text size="sm" c="dimmed">
                  {t('page.projectCount', { count: projects.length })}
                  {selectedFolder ? ` ${t('page.inThisFolder')}` : ''}
                </Text>
              </div>
            </Group>
            {isMobile ? (
              <ActionIcon
                variant="filled"
                color="blue.8"
                size="lg"
                radius="md"
                onClick={handleNewProject}
                aria-label={t('controls.newProject')}
              >
                <IconPlus size={18} />
              </ActionIcon>
            ) : (
              <Button
                leftSection={<IconPlus size={16} />}
                variant="filled"
                radius="md"
                size="sm"
                onClick={handleNewProject}
                color="blue.8"
                styles={{
                  root: {
                    fontWeight: 600,
                  },
                }}
              >
                {t('controls.newProject')}
              </Button>
            )}
          </Group>

          {/* ─── Favorites section (collapsible) ─────────────────── */}
          {favoriteProjects.length > 0 && (
            <Box mb={favoritesCollapsed ? 20 : 24}>
              <CollapsibleHeader
                icon={<IconStar size={13} />}
                title={t('sections.favorites')}
                count={favoriteProjects.length}
                collapsed={favoritesCollapsed}
                onToggle={() => setFavoritesCollapsed(!favoritesCollapsed)}
                isDark={isDark}
              />
              {!favoritesCollapsed && (
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing={16} verticalSpacing={16}>
                  {favoriteProjects.map((project) => (
                    <ProjectCard
                      key={project.projectId}
                      projectId={project.projectId}
                      uuid={project.uuid}
                      name={project.name}
                      description={project.description}
                      createdAt={project.createdAt}
                      updatedAt={project.updatedAt}
                      status={project.status}
                      model={project.model}
                      visibility={project.visibility}
                      fileCount={project.fileCount}
                      buildCount={project.buildCount}
                      sessionId={project.sessionId}
                      isFavorited={true}
                      isTemplate={project.isTemplate}
                      folderId={project.folderId}
                      userId={USER_ID}
                    />
                  ))}
                </SimpleGrid>
              )}
            </Box>
          )}

          {/* ─── Recent section (collapsible, capped at 10) ────────── */}
          {allRecentProjects.length > 0 && (
            <Box mb={recentCollapsed ? 20 : 24}>
              <CollapsibleHeader
                icon={<IconClock size={13} />}
                title={t('sections.recent')}
                count={allRecentProjects.length}
                collapsed={recentCollapsed}
                onToggle={() => setRecentCollapsed(!recentCollapsed)}
                isDark={isDark}
                extra={
                  !recentCollapsed && allRecentProjects.length > RECENT_LIMIT ? (
                    <Text
                      size="xs"
                      c={isDark ? '#3b82f6' : '#2563eb'}
                      fw={500}
                      onClick={() => setRecentShowAll(!recentShowAll)}
                      style={{ cursor: 'pointer' }}
                    >
                      {recentShowAll ? t('sections.showLess') : t('sections.more')}
                    </Text>
                  ) : undefined
                }
              />
              {!recentCollapsed && (
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing={16} verticalSpacing={16}>
                  {recentProjects.map((project) => (
                    <ProjectCard
                      key={project.projectId}
                      projectId={project.projectId}
                      uuid={project.uuid}
                      name={project.name}
                      description={project.description}
                      createdAt={project.createdAt}
                      updatedAt={project.updatedAt}
                      status={project.status}
                      model={project.model}
                      visibility={project.visibility}
                      fileCount={project.fileCount}
                      buildCount={project.buildCount}
                      sessionId={project.sessionId}
                      isFavorited={favoritedIds.has(project.projectId)}
                      isTemplate={project.isTemplate}
                      folderId={project.folderId}
                      userId={USER_ID}
                    />
                  ))}
                </SimpleGrid>
              )}
            </Box>
          )}

          {/* ─── All Projects ──────────────────────────────────────── */}
          <Box
            mb={20}
            style={{
              borderTop: `1px solid ${isDark ? '#1a1a1a' : '#e8e8e8'}`,
              paddingTop: 20,
            }}
          >
            <Group gap={8} mb={14}>
              <span style={{ color: isDark ? '#666' : '#999', display: 'flex' }}><IconApps size={13} /></span>
              <Text size="xs" fw={700} c={isDark ? '#888' : '#666'} style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
                {t('sections.allProjects')}
              </Text>
              <Text size="xs" c="dimmed" style={{ opacity: 0.5 }}>
                {projects.length}
              </Text>
            </Group>
          </Box>

          {/* Controls row */}
          <Group mb={20} gap={10} wrap="wrap">
            <TextInput
              aria-label={t('controls.searchPlaceholder')}
              placeholder={t('controls.searchPlaceholder')}
              leftSection={<IconSearch size={16} />}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.currentTarget.value)}
              style={{ flex: 1, minWidth: isMobile ? '100%' : 200, maxWidth: isMobile ? '100%' : 360 }}
              styles={{
                input: {
                  backgroundColor: isDark ? '#0c0816' : '#fff',
                  border: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`,
                  borderRadius: 8,
                  fontSize: 13,
                  height: 36,
                },
              }}
            />

            <SegmentedControl
              aria-label="Filter projects by visibility"
              value={visibilityFilter}
              onChange={(v) => setVisibilityFilter(v as VisibilityFilter)}
              data={[
                { value: 'all', label: t('controls.visibilityAll') },
                { value: 'private', label: `${t('controls.visibilityPrivate')}${privateCount ? ` (${privateCount})` : ''}` },
                { value: 'public', label: `${t('controls.visibilityPublic')}${publicCount ? ` (${publicCount})` : ''}` },
              ]}
              size="xs"
              styles={{
                root: {
                  backgroundColor: isDark ? '#0c0816' : '#f0f0f0',
                  border: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`,
                  borderRadius: 8,
                },
                indicator: {
                  backgroundColor: isDark ? '#1a1a1a' : '#fff',
                  borderRadius: 6,
                },
                label: {
                  fontSize: 12,
                  fontWeight: 500,
                  padding: '4px 12px',
                },
              }}
            />

            <Select
              aria-label="Sort projects"
              data={[
                { value: 'updatedAt', label: t('controls.sortUpdatedAt') },
                { value: 'createdAt', label: t('controls.sortCreatedAt') },
                { value: 'name', label: t('controls.sortName') },
                { value: 'status', label: t('controls.sortStatus') },
              ]}
              value={sortField}
              onChange={(v) => setSortField((v as SortField) || 'updatedAt')}
              leftSection={<IconSortAscending size={14} />}
              size="xs"
              w={150}
              styles={{
                input: {
                  backgroundColor: isDark ? '#0c0816' : '#fff',
                  border: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`,
                  borderRadius: 8,
                  fontSize: 12,
                  height: 30,
                },
              }}
            />

            {!isMobile && (
              <SegmentedControl
                aria-label="Project view"
                value={viewMode}
                onChange={(v) => setViewMode(v as ViewMode)}
                data={[
                  {
                    value: 'cards',
                    label: (
                      <>
                        <IconLayoutGrid size={15} aria-hidden />
                        <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
                          Grid view
                        </span>
                      </>
                    ),
                  },
                  {
                    value: 'table',
                    label: (
                      <>
                        <IconList size={15} aria-hidden />
                        <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
                          List view
                        </span>
                      </>
                    ),
                  },
                ]}
                size="xs"
                styles={{
                  root: {
                    backgroundColor: isDark ? '#0c0816' : '#f0f0f0',
                    border: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`,
                    borderRadius: 8,
                  },
                  indicator: {
                    backgroundColor: isDark ? '#1a1a1a' : '#fff',
                    borderRadius: 6,
                  },
                }}
              />
            )}
          </Group>

          {/* Projects list */}
          {loadTimedOut ? (
            <Box
              role="alert"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '80px 0',
              }}
            >
              <IconFolder size={48} style={{ color: isDark ? '#222' : '#ccc', marginBottom: 16 }} />
              <Text size="md" fw={500} mb={4}>
                {t('empty.loadFailed')}
              </Text>
              <Text size="sm" c="dimmed" mb={20} ta="center">
                {t('empty.loadFailedHint')}
              </Text>
              <Button variant="outline" color="gray" size="sm" onClick={() => window.location.reload()}>
                {t('empty.retry')}
              </Button>
            </Box>
          ) : !isLive ? (
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing={16} verticalSpacing={16}>
              {Array.from({ length: 6 }).map((_, i) => (
                <Box key={i} style={{ borderRadius: 12, border: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`, padding: 16, backgroundColor: isDark ? '#0c0816' : '#fff' }}>
                  <Skeleton height={16} width="70%" mb={10} />
                  <Skeleton height={12} width="40%" mb={16} />
                  <Group gap={6}>
                    <Skeleton height={20} width={60} radius="xl" />
                    <Skeleton height={20} width={50} radius="xl" />
                  </Group>
                </Box>
              ))}
            </SimpleGrid>
          ) : filteredProjects.length > 0 ? (
            viewMode === 'cards' ? (
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing={16} verticalSpacing={16}>
                {filteredProjects.map((project) => (
                  <ProjectCard
                    key={project.projectId}
                    projectId={project.projectId}
                    uuid={project.uuid}
                    name={project.name}
                    description={project.description}
                    createdAt={project.createdAt}
                    updatedAt={project.updatedAt}
                    status={project.status}
                    model={project.model}
                    visibility={project.visibility}
                    fileCount={project.fileCount}
                    buildCount={project.buildCount}
                    sessionId={project.sessionId}
                    isFavorited={favoritedIds.has(project.projectId)}
                    isTemplate={project.isTemplate}
                    folderId={project.folderId}
                    userId={USER_ID}
                  />
                ))}
              </SimpleGrid>
            ) : (
              <Box
                style={{
                  border: `1px solid ${isDark ? '#1a1a1a' : '#e5e5e5'}`,
                  borderRadius: 8,
                  overflow: 'hidden',
                  backgroundColor: isDark ? '#0c0816' : '#fff',
                }}
              >
                <TableHeader isDark={isDark} />
                {filteredProjects.map((project) => (
                  <ProjectRow
                    key={project.projectId}
                    projectId={project.projectId}
                    uuid={project.uuid}
                    name={project.name}
                    description={project.description}
                    createdAt={project.createdAt}
                    updatedAt={project.updatedAt}
                    status={project.status}
                    model={project.model}
                    provider={project.provider}
                    visibility={project.visibility}
                    fileCount={project.fileCount}
                    buildCount={project.buildCount}
                    sessionId={project.sessionId}
                    folderId={project.folderId}
                    userId={USER_ID}
                  />
                ))}
              </Box>
            )
          ) : (
            <Box
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '80px 0',
              }}
            >
              <IconFolder size={48} style={{ color: isDark ? '#222' : '#ccc', marginBottom: 16 }} />
              <Text size="md" c="dimmed" fw={500} mb={4}>
                {isLive ? t('empty.noProjectsFound') : t('empty.connecting')}
              </Text>
              <Text size="sm" c="dimmed" mb={20} style={{ opacity: 0.6 }}>
                {searchQuery
                  ? t('empty.tryDifferentSearch')
                  : visibilityFilter !== 'all'
                    ? visibilityFilter === 'private'
                      ? t('empty.noPrivateProjects')
                      : t('empty.noPublicProjects')
                    : isLive
                      ? t('empty.createFirst')
                      : t('empty.waitingForDatabase')}
              </Text>
              {!searchQuery && isLive && visibilityFilter === 'all' && (
                <Button
                  variant="outline"
                  color="gray"
                  size="sm"
                  leftSection={<IconPlus size={14} />}
                  onClick={handleNewProject}
                >
                  {t('empty.createProject')}
                </Button>
              )}
            </Box>
          )}
        </Box>
      </Box>

      <CreateFolderModal
        opened={createFolderOpen}
        onClose={() => setCreateFolderOpen(false)}
        userId={USER_ID}
      />
    </>
  );
}
