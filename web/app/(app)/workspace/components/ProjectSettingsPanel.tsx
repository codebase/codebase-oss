'use client';

import { useState, useEffect } from 'react';
import {
  Box, Text, TextInput, Select, Switch, Button, Group, Badge,
  Divider, CopyButton, ActionIcon, Tooltip, Stack, UnstyledButton, ScrollArea,
} from '@mantine/core';
import {
  IconCopy, IconCheck, IconGitFork, IconTrash, IconDownload,
  IconLock, IconWorld, IconEyeOff,
  IconBrandGithub, IconBrandGitlab, IconGitBranch, IconLink,
  IconCircleCheck, IconAlertCircle,
  IconSettings, IconShield, IconCode, IconTool, IconSparkles,
  IconChartBar,
} from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { updateProjectGitRepo, deleteProject } from '@/lib/projectMeta';
import { trpc } from '@/lib/trpc';
import { requestProjectExport } from '../projectExport';
import { useOptionalWorkspace } from '../contexts/WorkspaceContext';
import type { ColorScheme } from '../types';

interface ProjectSettingsPanelProps {
  projectId: string | null;
  userId: string;
  colors: ColorScheme;
  isDark: boolean;
}

const VISIBILITY_OPTIONS = [
  { value: 'private', label: 'Private — only you can access' },
  { value: 'unlisted', label: 'Unlisted — anyone with the link' },
  { value: 'public', label: 'Public — visible to everyone' },
];

const VISIBILITY_ICONS: Record<string, React.ReactNode> = {
  private: <IconLock size={14} />,
  unlisted: <IconEyeOff size={14} />,
  public: <IconWorld size={14} />,
};

type SettingsTab = 'general' | 'privacy' | 'gallery' | 'git' | 'advanced';

const TABS: { value: SettingsTab; label: string; icon: React.ReactNode; description: string }[] = [
  { value: 'general', label: 'General', icon: <IconSettings size={16} />, description: 'Project name, version, and metadata' },
  { value: 'privacy', label: 'Privacy', icon: <IconShield size={16} />, description: 'Visibility and sharing settings' },
  { value: 'gallery', label: 'Gallery', icon: <IconSparkles size={16} />, description: 'Publish your project to the community gallery' },
  { value: 'git', label: 'Git', icon: <IconCode size={16} />, description: 'Repository and sync configuration' },
  { value: 'advanced', label: 'Advanced', icon: <IconTool size={16} />, description: 'Export, fork, and danger zone' },
];

export function ProjectSettingsPanel({ projectId, userId, colors, isDark }: ProjectSettingsPanelProps) {
  const project = useQuery(
    api.projects.get,
    projectId ? { projectId, viewerUserId: userId || undefined } : 'skip',
  );
  const updateSettings = useMutation(api.projects.updateSettings);

  const forkProject = useMutation(api.projects.fork);

  const workspace = useOptionalWorkspace();
  const publishMutation = trpc.gallery.publish.useMutation();
  const unpublishMutation = trpc.gallery.unpublish.useMutation();

  // An expired or missing session surfaces as a tRPC UNAUTHORIZED; route it to
  // the sign-in modal instead of a generic failure toast.
  const promptSignInIfUnauthorized = (err: unknown): boolean => {
    const code = (err as { data?: { code?: string } } | null)?.data?.code;
    if (code !== 'UNAUTHORIZED') return false;
    workspace?.setAuthModalReason('publish-requires-auth');
    workspace?.setShowAuthModal(true);
    return true;
  };

  const [activeTab, setActiveTab] = useState<SettingsTab>('general');

  // Local form state
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<string>('private');
  const [galleryListed, setGalleryListed] = useState(false);
  const [version, setVersion] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Gallery publish state
  const publishStatus = useQuery(api.gallery.getPublishStatus, projectId ? { projectId } : 'skip');
  const analyticsSummary = useQuery(
    api.publishedAnalytics.summaryForProject,
    projectId && publishStatus?.isPublished ? { projectId, userId, windowDays: 30 } : 'skip',
  );
  const [galleryTitle, setGalleryTitle] = useState('');
  const [galleryDescription, setGalleryDescription] = useState('');
  const [galleryTags, setGalleryTags] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);

  // Git repo state
  const [gitRepoUrl, setGitRepoUrl] = useState('');
  const [gitBranch, setGitBranch] = useState('main');
  const [gitProvider, setGitProvider] = useState<string>('github');
  const [gitDirty, setGitDirty] = useState(false);
  const [gitSaving, setGitSaving] = useState(false);

  // Sync from Convex project data
  useEffect(() => {
    if (!project) return;
    setName(project.name || '');
    setVisibility(project.visibility || 'private');
    setGalleryListed(project.galleryListed ?? false);
    setVersion(project.version || '1.0.0');
    setDirty(false);
    setGalleryTitle(project.name || project.slug || '');
    setGalleryDescription(project.originalPrompt?.slice(0, 200) || '');
    setGalleryTags('');
    setGitRepoUrl(project.gitRepoUrl || '');
    setGitBranch(project.gitBranch || 'main');
    setGitProvider(project.gitProvider || 'github');
    setGitDirty(false);
  }, [project]);

  const handleSave = async () => {
    if (!projectId) return;
    setSaving(true);
    try {
      await updateSettings({
        projectId,
        userId,
        name: name || undefined,
        visibility: visibility as 'private' | 'unlisted' | 'public',
        galleryListed,
        version: version || undefined,
      });
      setDirty(false);
      notifications.show({ title: 'Settings saved', message: 'Project settings updated.', color: 'green' });
    } catch (err) {
      notifications.show({ title: 'Error', message: err instanceof Error ? err.message : 'Failed to save', color: 'red' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGitRepo = async () => {
    if (!projectId) return;
    setGitSaving(true);
    try {
      await updateProjectGitRepo(projectId, {
        gitRepoUrl: gitRepoUrl || undefined,
        gitProvider: gitProvider || undefined,
        gitBranch: gitBranch || 'main',
      });
      setGitDirty(false);
      notifications.show({ title: 'Git settings saved', message: 'Repository configuration updated.', color: 'green' });
    } catch (err) {
      notifications.show({ title: 'Error', message: err instanceof Error ? err.message : 'Failed to save git settings', color: 'red' });
    } finally {
      setGitSaving(false);
    }
  };



  const handlePublish = async () => {
    if (!projectId || !galleryTitle.trim()) return;
    setPublishing(true);
    try {
      await publishMutation.mutateAsync({
        projectId,
        title: galleryTitle.trim(),
        description: galleryDescription.trim(),
        tags: galleryTags.split(',').map(t => t.trim()).filter(Boolean),
      });
      notifications.show({ title: 'Published', message: 'Your project is now live in the gallery.', color: 'green' });
    } catch (err) {
      if (promptSignInIfUnauthorized(err)) return;
      notifications.show({ title: 'Publish failed', message: err instanceof Error ? err.message : 'Failed to publish', color: 'red' });
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    if (!projectId) return;
    setUnpublishing(true);
    try {
      await unpublishMutation.mutateAsync({ projectId });
      notifications.show({ title: 'Unpublished', message: 'Project removed from the gallery.', color: 'gray' });
    } catch (err) {
      if (promptSignInIfUnauthorized(err)) return;
      notifications.show({ title: 'Error', message: err instanceof Error ? err.message : 'Failed to unpublish', color: 'red' });
    } finally {
      setUnpublishing(false);
    }
  };

  const handleFork = async () => {
    if (!projectId) return;
    try {
      await forkProject({ sourceProjectId: projectId, userId });
      notifications.show({ title: 'Forked', message: 'Project forked to your library.', color: 'green' });
    } catch (err) {
      notifications.show({ title: 'Error', message: err instanceof Error ? err.message : 'Failed to fork', color: 'red' });
    }
  };

  const handleDelete = async () => {
    if (!projectId) return;
    try {
      await deleteProject(projectId);
      notifications.show({ title: 'Deleted', message: 'Project has been deleted.', color: 'red' });
    } catch (err) {
      notifications.show({ title: 'Error', message: err instanceof Error ? err.message : 'Failed to delete', color: 'red' });
    }
  };

  const handleDownload = async () => {
    if (!projectId) return;
    setDownloading(true);
    try {
      const response = await requestProjectExport(projectId, () => {
        workspace?.setAuthModalReason('download-requires-auth');
        workspace?.setShowAuthModal(true);
      });
      if (!response) return;
      if (!response.ok) {
        throw new Error(`Export failed (${response.status})`);
      }

      const blob = await response.blob();
      let fileName = `${name || project?.slug || projectId}.zip`;
      const disposition = response.headers.get('Content-Disposition');
      if (disposition) {
        const match = disposition.match(/filename="?([^"]+)"?/);
        if (match?.[1]) fileName = match[1];
      }

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      notifications.show({ title: 'Download started', message: 'Your project ZIP is downloading.', color: 'teal' });
    } catch (err) {
      notifications.show({ title: 'Download failed', message: err instanceof Error ? err.message : 'Failed to export', color: 'red' });
    } finally {
      setDownloading(false);
    }
  };

  // Sharing a workspace with another person is not a thing yet: share tokens
  // are logged by the socket handler but grant nothing, and there is no
  // membership table, so a workspace URL opens only for its owner. What does
  // reach other people is a published gallery page or a deployed URL.
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicPreviewUrl = projectId && publishStatus?.isPublished
    ? `${origin}/gallery/${encodeURIComponent(projectId)}`
    : '';

  // Shared input styles
  const inputStyles = {
    input: {
      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#fff',
      border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.1)'}`,
    },
    label: { color: colors.text, fontSize: 13, fontWeight: 500 as const, marginBottom: 6 },
  };

  const monoInputStyles = {
    ...inputStyles,
    input: { ...inputStyles.input, fontFamily: 'monospace', fontSize: 12 },
  };

  if (!projectId) {
    return (
      <Box style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', height: '100%', minHeight: 300,
      }}>
        <Box style={{ opacity: 0.3 }}>
          <IconSettings size={32} style={{ color: colors.accent, marginBottom: 12, display: 'block', marginInline: 'auto' }} />
        </Box>
        <Text size="sm" fw={500} c="dimmed">No project yet</Text>
        <Text size="xs" c="dimmed" mt={4} style={{ opacity: 0.5 }}>
          Start a build to access project settings
        </Text>
      </Box>
    );
  }

  if (!project) {
    return (
      <Box style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', height: '100%', minHeight: 300,
      }}>
        <Box style={{ opacity: 0.3 }}>
          <IconSettings size={32} style={{ color: colors.accent, marginBottom: 12, display: 'block', marginInline: 'auto' }} />
        </Box>
        <Text size="sm" fw={500} c="dimmed">Loading settings...</Text>
      </Box>
    );
  }

  const currentTab = TABS.find(t => t.value === activeTab)!;

  return (
    <Box style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <Box px="lg" py="md" style={{ borderBottom: `1px solid ${colors.border}`, flexShrink: 0 }}>
        <Text size="lg" fw={700} c={colors.text}>Settings</Text>
      </Box>

      {/* Body: sidebar tabs + content */}
      <Box style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        {/* Left nav */}
        <Box
          style={{
            width: 180,
            flexShrink: 0,
            borderRight: `1px solid ${colors.border}`,
            padding: '12px 8px',
          }}
        >
          <Stack gap={2}>
            {TABS.map((tab) => (
              <UnstyledButton
                key={tab.value}
                onClick={() => setActiveTab(tab.value)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  width: '100%',
                  padding: '8px 12px',
                  borderRadius: 6,
                  fontSize: 13,
                  fontWeight: activeTab === tab.value ? 500 : 400,
                  color: activeTab === tab.value
                    ? colors.text
                    : colors.textMuted,
                  backgroundColor: activeTab === tab.value
                    ? (isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)')
                    : 'transparent',
                  transition: 'all 0.12s ease',
                  cursor: 'pointer',
                }}
                onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
                  if (activeTab !== tab.value) {
                    e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)';
                  }
                }}
                onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
                  if (activeTab !== tab.value) {
                    e.currentTarget.style.backgroundColor = 'transparent';
                  }
                }}
              >
                <span style={{ opacity: activeTab === tab.value ? 1 : 0.5 }}>{tab.icon}</span>
                <span>{tab.label}</span>
              </UnstyledButton>
            ))}
          </Stack>
        </Box>

        {/* Right content */}
        <ScrollArea style={{ flex: 1, minHeight: 0 }}>
          <Box px="xl" py="lg" style={{ maxWidth: 560 }}>
            {/* Section header */}
            <Box mb="lg">
              <Text size="md" fw={600} c={colors.text}>{currentTab.label}</Text>
              <Text size="xs" c={colors.textMuted} mt={2}>{currentTab.description}</Text>
            </Box>

            {/* ─── General ─────────────────────────────── */}
            {activeTab === 'general' && (
              <Stack gap="md">
                <TextInput
                  label="Project Name"
                  size="sm"
                  value={name}
                  onChange={(e) => { setName(e.currentTarget.value); setDirty(true); }}
                  placeholder="My Awesome Project"
                  styles={inputStyles}
                />
                <TextInput
                  label="Version"
                  size="sm"
                  value={version}
                  onChange={(e) => { setVersion(e.currentTarget.value); setDirty(true); }}
                  placeholder="1.0.0"
                  styles={{ ...monoInputStyles, input: { ...monoInputStyles.input, maxWidth: 140 } }}
                />

                <Divider color={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'} />

                <Box>
                  <Text size="xs" fw={500} c={colors.textMuted} mb={8}>Project Info</Text>
                  <Group gap="xs" wrap="wrap">
                    <Badge size="sm" variant="light" color="gray">Type: {project.type || 'unknown'}</Badge>
                    <Badge size="sm" variant="light" color="gray">Status: {project.status}</Badge>
                    {project.buildCount ? <Badge size="sm" variant="light" color="blue">{project.buildCount} builds</Badge> : null}
                    {project.fileCount ? <Badge size="sm" variant="light" color="blue">{project.fileCount} files</Badge> : null}
                  </Group>
                </Box>

                <Group gap="xs" mt={4}>
                  <Text size="xs" c={colors.textMuted}>Created:</Text>
                  <Text size="xs" c={colors.text}>{new Date(project.createdAt).toLocaleDateString()}</Text>
                  <Text size="xs" c={colors.textMuted} ml="sm">Updated:</Text>
                  <Text size="xs" c={colors.text}>{new Date(project.updatedAt).toLocaleDateString()}</Text>
                </Group>

                {dirty && (
                  <Button size="sm" color="blue" loading={saving} onClick={handleSave} style={{ alignSelf: 'flex-start' }} mt="xs">
                    Save
                  </Button>
                )}
              </Stack>
            )}

            {/* ─── Privacy ─────────────────────────────── */}
            {activeTab === 'privacy' && (
              <Stack gap="md">
                <Select
                  label="Visibility"
                  size="sm"
                  data={VISIBILITY_OPTIONS}
                  value={visibility}
                  onChange={(v) => {
                    if (v) {
                      setVisibility(v);
                      setDirty(true);
                      if (v !== 'public') setGalleryListed(false);
                    }
                  }}
                  leftSection={VISIBILITY_ICONS[visibility]}
                  styles={inputStyles}
                />

                {visibility === 'public' && (
                  <Switch
                    label="List in Gallery"
                    description="Show this project in the public gallery for others to discover"
                    size="sm"
                    checked={galleryListed}
                    onChange={(e) => { setGalleryListed(e.currentTarget.checked); setDirty(true); }}
                    styles={{
                      label: { color: colors.text, fontSize: 13 },
                      description: { color: colors.textMuted, fontSize: 12 },
                    }}
                  />
                )}

                <Divider color={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'} />

                <Box data-testid="share-section">
                  <Text size="xs" fw={500} c={colors.text} mb={2}>Share</Text>
                  {publicPreviewUrl ? (
                    <>
                      <Text size="xs" c={colors.textMuted} mb={6}>Anyone with this link can see the published app.</Text>
                      <LinkCopyRow value={publicPreviewUrl} testId="copy-preview-link" inputStyles={inputStyles.input} />
                    </>
                  ) : (
                    <>
                      <Text size="xs" c={colors.textMuted} mb={8}>
                        Only published or deployed apps can be shared. Publish to the gallery for a public link, or
                        deploy from the rocket button above the preview for a live URL.
                      </Text>
                      <Button size="xs" variant="light" onClick={() => setActiveTab('gallery')} data-testid="share-publish-to-gallery">
                        Publish to gallery
                      </Button>
                    </>
                  )}
                </Box>

                {dirty && (
                  <Button size="sm" color="blue" loading={saving} onClick={handleSave} style={{ alignSelf: 'flex-start' }} mt="xs">
                    Save
                  </Button>
                )}
              </Stack>
            )}

            {/* ─── Git ─────────────────────────────────── */}
            {activeTab === 'git' && (
              <Stack gap="md">
                <Select
                  label="Provider"
                  size="sm"
                  data={[
                    { value: 'github', label: 'GitHub' },
                    { value: 'gitlab', label: 'GitLab' },
                    { value: 'bitbucket', label: 'Bitbucket' },
                    { value: 'custom', label: 'Custom Git URL' },
                  ]}
                  value={gitProvider}
                  onChange={(v) => { if (v) { setGitProvider(v); setGitDirty(true); } }}
                  leftSection={
                    gitProvider === 'github' ? <IconBrandGithub size={14} /> :
                    gitProvider === 'gitlab' ? <IconBrandGitlab size={14} /> :
                    <IconLink size={14} />
                  }
                  styles={inputStyles}
                />

                <TextInput
                  label="Repository URL"
                  size="sm"
                  value={gitRepoUrl}
                  onChange={(e) => { setGitRepoUrl(e.currentTarget.value); setGitDirty(true); }}
                  placeholder={
                    gitProvider === 'github' ? 'https://github.com/user/repo.git' :
                    gitProvider === 'gitlab' ? 'https://gitlab.com/user/repo.git' :
                    'https://git.example.com/user/repo.git'
                  }
                  leftSection={<IconLink size={14} />}
                  styles={monoInputStyles}
                />

                <TextInput
                  label="Branch"
                  size="sm"
                  value={gitBranch}
                  onChange={(e) => { setGitBranch(e.currentTarget.value); setGitDirty(true); }}
                  placeholder="main"
                  leftSection={<IconGitBranch size={14} />}
                  styles={{ ...monoInputStyles, input: { ...monoInputStyles.input, maxWidth: 200 } }}
                />

                <Box>
                  <Text size="xs" fw={500} c={colors.text} mb={4}>Authentication</Text>
                  <Text size="xs" c={colors.textMuted} style={{ opacity: 0.6 }}>
                    Tokens are encrypted server-side and never stored in plaintext.
                  </Text>
                </Box>

                {gitDirty && (
                  <Button size="sm" color="blue" loading={gitSaving} onClick={handleSaveGitRepo} style={{ alignSelf: 'flex-start' }}>
                    Save
                  </Button>
                )}

                {gitRepoUrl && !gitDirty && (
                  <>
                    <Divider color={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'} />

                    {project.gitLastSyncAt && (
                      <Group gap={6}>
                        {project.gitSyncStatus === 'success' ? (
                          <IconCircleCheck size={13} style={{ color: '#22c55e' }} />
                        ) : project.gitSyncStatus === 'error' ? (
                          <IconAlertCircle size={13} style={{ color: '#ef4444' }} />
                        ) : null}
                        <Text size="xs" c={colors.textMuted}>
                          Last synced: {new Date(project.gitLastSyncAt).toLocaleString()}
                        </Text>
                      </Group>
                    )}
                    {project.gitSyncError && (
                      <Text size="xs" c="red" style={{ fontFamily: 'monospace', fontSize: 11 }}>
                        {project.gitSyncError}
                      </Text>
                    )}
                  </>
                )}

                {!gitRepoUrl && !gitDirty && (
                  <Text size="xs" c={colors.textMuted} style={{ opacity: 0.6 }}>
                    Connect a Git repository to push your project code to GitHub, GitLab, or any Git remote.
                  </Text>
                )}
              </Stack>
            )}

            {/* ─── Gallery ──────────────────────────────── */}
            {activeTab === 'gallery' && (
              <Stack gap="md">
                {publishStatus?.isPublished ? (
                  <>
                    <Group gap="sm" align="center">
                      <Badge color="green" variant="light" size="lg">Published</Badge>
                      <Text size="xs" c={colors.textMuted}>
                        Since {publishStatus.publishedAt ? new Date(publishStatus.publishedAt).toLocaleDateString() : 'unknown'}
                      </Text>
                    </Group>

                    <Group gap="lg">
                      <Group gap={4}>
                        <Text size="sm" fw={600} c={colors.text}>{publishStatus.viewCount ?? 0}</Text>
                        <Text size="xs" c={colors.textMuted}>views</Text>
                      </Group>
                      <Group gap={4}>
                        <Text size="sm" fw={600} c={colors.text}>{publishStatus.forkCount ?? 0}</Text>
                        <Text size="xs" c={colors.textMuted}>forks</Text>
                      </Group>
                    </Group>

                    <Box
                      p="sm"
                      style={{
                        border: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
                        borderRadius: 8,
                        backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
                      }}
                    >
                      <Group gap={6} mb="xs">
                        <IconChartBar size={14} style={{ color: colors.textMuted }} />
                        <Text size="xs" fw={700} c={colors.text} tt="uppercase">First-party analytics</Text>
                        <Badge size="xs" variant="light" color="gray">cookie-free</Badge>
                      </Group>
                      <Group gap="lg" align="flex-start">
                        <Stack gap={2} style={{ flex: 1, minWidth: 120 }}>
                          <Text size="xs" c={colors.textMuted}>Top pages</Text>
                          {(analyticsSummary?.topPages?.length ? analyticsSummary.topPages : [{ value: '/', count: 0 }]).slice(0, 3).map((row) => (
                            <Group key={row.value} justify="space-between" gap="xs" wrap="nowrap">
                              <Text size="xs" c={colors.text} truncate>{row.value}</Text>
                              <Text size="xs" c={colors.textMuted}>{row.count}</Text>
                            </Group>
                          ))}
                        </Stack>
                        <Stack gap={2} style={{ flex: 1, minWidth: 120 }}>
                          <Text size="xs" c={colors.textMuted}>Referrers</Text>
                          {(analyticsSummary?.referrers?.length ? analyticsSummary.referrers : [{ value: 'direct', count: 0 }]).slice(0, 3).map((row) => (
                            <Group key={row.value} justify="space-between" gap="xs" wrap="nowrap">
                              <Text size="xs" c={colors.text} truncate>{row.value}</Text>
                              <Text size="xs" c={colors.textMuted}>{row.count}</Text>
                            </Group>
                          ))}
                        </Stack>
                        <Stack gap={2} style={{ flex: 1, minWidth: 96 }}>
                          <Text size="xs" c={colors.textMuted}>Devices</Text>
                          {(analyticsSummary?.devices?.length ? analyticsSummary.devices : [{ value: 'unknown', count: 0 }]).slice(0, 3).map((row) => (
                            <Group key={row.value} justify="space-between" gap="xs" wrap="nowrap">
                              <Text size="xs" c={colors.text} tt="capitalize">{row.value}</Text>
                              <Text size="xs" c={colors.textMuted}>{row.count}</Text>
                            </Group>
                          ))}
                        </Stack>
                      </Group>
                    </Box>

                    <Divider color={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'} />

                    <TextInput
                      label="Title"
                      size="sm"
                      value={galleryTitle}
                      onChange={(e) => setGalleryTitle(e.currentTarget.value)}
                      styles={inputStyles}
                    />
                    <TextInput
                      label="Description"
                      size="sm"
                      value={galleryDescription}
                      onChange={(e) => setGalleryDescription(e.currentTarget.value)}
                      styles={inputStyles}
                    />
                    <TextInput
                      label="Tags"
                      size="sm"
                      value={galleryTags}
                      onChange={(e) => setGalleryTags(e.currentTarget.value)}
                      placeholder="dashboard, react, dark-mode"
                      description="Comma-separated tags for discoverability"
                      styles={{ ...inputStyles, description: { fontSize: 11, color: colors.textMuted } }}
                    />

                    <Group gap="xs">
                      <Button size="sm" color="blue" loading={publishing} onClick={handlePublish}>
                        Update Listing
                      </Button>
                      <Button size="sm" variant="subtle" color="red" loading={unpublishing} onClick={handleUnpublish}>
                        Unpublish
                      </Button>
                    </Group>
                  </>
                ) : (
                  <>
                    <Text size="sm" c={colors.text}>
                      Share your project with the community by publishing it to the Gallery.
                    </Text>
                    <Text size="xs" c={colors.textMuted}>
                      A snapshot of your project files will be saved so others can preview and fork it.
                    </Text>

                    <Divider color={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'} />

                    <TextInput
                      label="Title"
                      size="sm"
                      value={galleryTitle}
                      onChange={(e) => setGalleryTitle(e.currentTarget.value)}
                      placeholder="My Awesome App"
                      styles={inputStyles}
                    />
                    <TextInput
                      label="Description"
                      size="sm"
                      value={galleryDescription}
                      onChange={(e) => setGalleryDescription(e.currentTarget.value)}
                      placeholder="A brief description of what this project does"
                      styles={inputStyles}
                    />
                    <TextInput
                      label="Tags"
                      size="sm"
                      value={galleryTags}
                      onChange={(e) => setGalleryTags(e.currentTarget.value)}
                      placeholder="dashboard, react, dark-mode"
                      description="Comma-separated tags for discoverability"
                      styles={{ ...inputStyles, description: { fontSize: 11, color: colors.textMuted } }}
                    />

                    <Button
                      size="sm"
                      color="blue"
                      leftSection={<IconSparkles size={14} />}
                      loading={publishing}
                      onClick={handlePublish}
                      disabled={!galleryTitle.trim()}
                      style={{ alignSelf: 'flex-start' }}
                    >
                      Publish to Gallery
                    </Button>
                  </>
                )}
              </Stack>
            )}

            {/* ─── Advanced ────────────────────────────── */}
            {activeTab === 'advanced' && (
              <Stack gap="md">
                <Box>
                  <Text size="xs" fw={500} c={colors.text} mb={8}>Export</Text>
                  <Group gap="xs">
                    <Button
                      size="xs"
                      variant="light"
                      color="teal"
                      leftSection={<IconDownload size={14} />}
                      loading={downloading}
                      onClick={handleDownload}
                    >
                      Download ZIP
                    </Button>
                    <Button
                      size="xs"
                      variant="light"
                      color="blue"
                      leftSection={<IconGitFork size={14} />}
                      onClick={handleFork}
                    >
                      Fork Project
                    </Button>
                    {project.forkedFrom && (
                      <Badge size="sm" variant="outline" color="blue">Forked</Badge>
                    )}
                    {(project.forkCount ?? 0) > 0 && (
                      <Badge size="sm" variant="light" color="blue">{project.forkCount} forks</Badge>
                    )}
                  </Group>
                </Box>

                <Divider color={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'} />

                <Box>
                  <Text size="xs" fw={500} c={colors.text} mb={8}>Identifiers</Text>
                  <Stack gap={4}>
                    <Group gap="xs">
                      <Text size="xs" c={colors.textMuted} style={{ width: 80 }}>Project ID</Text>
                      <Text size="xs" c={colors.text} style={{ fontFamily: 'monospace' }}>{project.projectId}</Text>
                    </Group>
                    <Group gap="xs">
                      <Text size="xs" c={colors.textMuted} style={{ width: 80 }}>UUID</Text>
                      <Text size="xs" c={colors.text} style={{ fontFamily: 'monospace' }}>{project.uuid}</Text>
                    </Group>
                  </Stack>
                </Box>

                <Divider color={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'} />

                <Box>
                  <Text size="sm" fw={500} c="red" mb={8}>Danger Zone</Text>
                  <Text size="xs" c={colors.textMuted} mb={8}>
                    Deleting a project is permanent and cannot be undone.
                  </Text>
                  {!confirmDelete ? (
                    <Button
                      size="xs"
                      variant="outline"
                      color="red"
                      leftSection={<IconTrash size={14} />}
                      onClick={() => setConfirmDelete(true)}
                    >
                      Delete Project
                    </Button>
                  ) : (
                    <Group gap="xs">
                      <Button size="xs" color="red" onClick={handleDelete}>Yes, Delete</Button>
                      <Button size="xs" variant="subtle" color="gray" onClick={() => setConfirmDelete(false)}>Cancel</Button>
                    </Group>
                  )}
                </Box>
              </Stack>
            )}
          </Box>
        </ScrollArea>
      </Box>
    </Box>
  );
}

function LinkCopyRow({ value, testId, inputStyles }: { value: string; testId: string; inputStyles: React.CSSProperties }) {
  return (
    <Group gap={6} wrap="nowrap">
      <TextInput
        size="xs"
        value={value}
        readOnly
        style={{ flex: 1, minWidth: 0 }}
        styles={{ input: { ...inputStyles, fontFamily: 'monospace', fontSize: 11, cursor: 'text' } }}
      />
      <CopyButton value={value}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? 'Copied' : 'Copy link'}>
            <ActionIcon size="md" variant="light" color={copied ? 'green' : 'gray'} onClick={copy} aria-label="Copy link" data-testid={testId}>
              {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
    </Group>
  );
}
