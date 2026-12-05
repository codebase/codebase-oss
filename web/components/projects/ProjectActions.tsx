'use client';

import { Menu, ActionIcon, useMantineColorScheme, Modal, TextInput, Button, Group, Select, Text, Textarea } from '@mantine/core';
import {
  IconDotsVertical,
  IconExternalLink,
  IconPencil,
  IconFolderSymlink,
  IconEye,
  IconEyeOff,
  IconTrash,
  IconCopy,
  IconDownload,
  IconTemplate,
  IconTemplateOff,
} from '@tabler/icons-react';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { renameProject, moveProject, deleteProject, setProjectTemplate } from '@/lib/projectMeta';
import { backendFetch, getBackendHttpBase } from '@/lib/backend';

interface ProjectActionsProps {
  projectId: string;
  uuid: string;
  name: string;
  visibility: 'private' | 'public' | 'unlisted';
  isTemplate?: boolean;
  folderId?: string | null;
  userId: string;
  onDownload?: () => void;
}

export function ProjectActions({
  projectId, uuid, name, visibility, isTemplate = false,
  folderId, userId, onDownload,
}: ProjectActionsProps) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('projects.actions');
  const common = useTranslations('common');
  const isDark = colorScheme === 'dark';
  const router = useRouter();

  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [newName, setNewName] = useState(name);
  const [templateDesc, setTemplateDesc] = useState('');
  const [isDownloading, setIsDownloading] = useState(false);

  const visibilityMutation = useMutation(api.projects.setVisibility);

  const foldersResult = useQuery(api.folders.list, { userId });
  const folders: Array<{ _id: string; name: string }> = foldersResult ?? [];

  const handleRename = async () => {
    if (newName.trim()) {
      await renameProject(projectId, newName.trim());
      setRenameModalOpen(false);
    }
  };

  const handleMove = async (targetFolderId: string | null) => {
    await moveProject(projectId, targetFolderId);
    setMoveModalOpen(false);
  };

  const handleDelete = async () => {
    await deleteProject(projectId);
    setDeleteModalOpen(false);
  };

  const handleToggleVisibility = async () => {
    await visibilityMutation({
      projectId,
      userId,
      visibility: visibility === 'private' ? 'public' : 'private',
    });
  };

  const handleSetTemplate = async () => {
    await setProjectTemplate(projectId, true, templateDesc.trim() || undefined);
    setTemplateModalOpen(false);
    setTemplateDesc('');
  };

  const handleUnsetTemplate = async () => {
    await setProjectTemplate(projectId, false);
  };

  const handleDownload = async () => {
    if (onDownload) {
      onDownload();
      return;
    }
    // Fallback: download via the backend export endpoint
    try {
      setIsDownloading(true);
      const response = await backendFetch(`${getBackendHttpBase()}/project/${encodeURIComponent(projectId)}/export`);
      if (!response.ok) throw new Error(`Export failed (${response.status})`);

      const blob = await response.blob();
      let fileName = `${name || projectId}.zip`;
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
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Download failed:', err);
    } finally {
      setIsDownloading(false);
    }
  };

  const menuStyles = {
    dropdown: {
      backgroundColor: isDark ? '#141414' : '#fff',
      border: `1px solid ${isDark ? '#2a2a2a' : '#e5e5e5'}`,
      borderRadius: 8,
    },
    item: {
      fontSize: 13,
      padding: '8px 12px',
      borderRadius: 6,
      color: isDark ? '#ccc' : '#333',
    },
  };

  const modalStyles = {
    header: { backgroundColor: isDark ? '#141414' : '#fff' },
    body: { backgroundColor: isDark ? '#141414' : '#fff' },
    content: { borderRadius: 12, border: `1px solid ${isDark ? '#2a2a2a' : '#e0e0e0'}` },
    title: { color: isDark ? '#eee' : '#111', fontWeight: 600 },
    close: { color: isDark ? '#888' : '#666' },
  };

  const inputStyles = {
    label: { color: isDark ? '#ccc' : '#333', fontWeight: 500, marginBottom: 4 },
    input: {
      backgroundColor: isDark ? '#1e1e1e' : '#eef0f4',
      border: `1px solid ${isDark ? '#333' : '#ddd'}`,
      borderRadius: 8,
      color: isDark ? '#eee' : '#111',
    },
  };

  return (
    <>
      <Menu position="bottom-end" shadow="lg" width={200} styles={menuStyles}>
        <Menu.Target>
          <ActionIcon
            variant="subtle"
            size="xs"
            color="gray"
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <IconDotsVertical size={14} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            leftSection={<IconExternalLink size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              router.push(`/workspace/${uuid}`);
            }}
          >
            {t('openWorkspace')}
          </Menu.Item>
          <Menu.Item
            leftSection={<IconDownload size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              handleDownload();
            }}
            disabled={isDownloading}
          >
            {isDownloading ? t('downloading') : t('download')}
          </Menu.Item>
          <Menu.Divider />
          <Menu.Item
            leftSection={<IconPencil size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              setNewName(name);
              setRenameModalOpen(true);
            }}
          >
            {t('rename')}
          </Menu.Item>
          <Menu.Item
            leftSection={<IconFolderSymlink size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              setMoveModalOpen(true);
            }}
          >
            {t('moveToFolder')}
          </Menu.Item>
          <Menu.Item
            leftSection={visibility === 'private' ? <IconEye size={14} /> : <IconEyeOff size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              handleToggleVisibility();
            }}
          >
            {visibility === 'private' ? t('makePublic') : t('makePrivate')}
          </Menu.Item>
          <Menu.Divider />
          {isTemplate ? (
            <Menu.Item
              leftSection={<IconTemplateOff size={14} />}
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                handleUnsetTemplate();
              }}
            >
              {t('removeTemplate')}
            </Menu.Item>
          ) : (
            <Menu.Item
              leftSection={<IconTemplate size={14} />}
              onClick={(e: React.MouseEvent) => {
                e.preventDefault();
                e.stopPropagation();
                setTemplateModalOpen(true);
              }}
            >
              {t('setAsTemplate')}
            </Menu.Item>
          )}
          <Menu.Item
            leftSection={<IconCopy size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              navigator.clipboard.writeText(`${window.location.origin}/workspace/${uuid}`);
            }}
          >
            {t('copyLink')}
          </Menu.Item>
          <Menu.Divider />
          <Menu.Item
            color="red"
            leftSection={<IconTrash size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.preventDefault();
              e.stopPropagation();
              setDeleteModalOpen(true);
            }}
          >
            {t('delete')}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>

      {/* Rename Modal */}
      <Modal
        opened={renameModalOpen}
        onClose={() => setRenameModalOpen(false)}
        title={t('renameProject')}
        size="sm"
        centered
        styles={modalStyles}
      >
        <TextInput
          value={newName}
          onChange={(e) => setNewName(e.currentTarget.value)}
          placeholder={t('projectName')}
          mb={16}
          autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') handleRename(); }}
          styles={inputStyles}
        />
        <Group justify="flex-end">
          <Button variant="subtle" color="gray" onClick={() => setRenameModalOpen(false)}>{common('cancel')}</Button>
          <Button onClick={handleRename} color="blue">{t('rename')}</Button>
        </Group>
      </Modal>

      {/* Move Modal */}
      <Modal
        opened={moveModalOpen}
        onClose={() => setMoveModalOpen(false)}
        title={t('moveTitle')}
        size="sm"
        centered
        styles={modalStyles}
      >
        <Select
          label={t('selectFolder')}
          placeholder={t('chooseFolder')}
          data={[
            { value: '__root__', label: t('rootFolder') },
            ...(folders || []).map(f => ({ value: f._id, label: f.name })),
          ]}
          defaultValue={folderId || '__root__'}
          mb={16}
          styles={inputStyles}
          onChange={(val) => handleMove(val === '__root__' ? null : val)}
        />
      </Modal>

      {/* Set as Template Modal */}
      <Modal
        opened={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        title={t('templateTitle')}
        size="sm"
        centered
        styles={modalStyles}
      >
        <Text size="sm" c={isDark ? '#aaa' : '#555'} mb={12}>
          {t('templateDescription')}
        </Text>
        <Textarea
          label={t('templateDescriptionLabel')}
          placeholder={t('templateDescriptionPlaceholder')}
          value={templateDesc}
          onChange={(e) => setTemplateDesc(e.currentTarget.value)}
          minRows={3}
          mb={16}
          styles={inputStyles}
        />
        <Group justify="flex-end">
          <Button variant="subtle" color="gray" onClick={() => setTemplateModalOpen(false)}>{common('cancel')}</Button>
          <Button color="indigo" onClick={handleSetTemplate} styles={{ root: { color: '#fff' } }}>
            {t('setAsTemplate')}
          </Button>
        </Group>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        opened={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        title={t('deleteTitle')}
        size="sm"
        centered
        styles={modalStyles}
      >
        <Text size="sm" c={isDark ? '#aaa' : '#555'} mb={16}>
          {t('deleteDescriptionBefore')}<strong>{name}</strong>{t('deleteDescriptionAfter')}
        </Text>
        <Group justify="flex-end">
          <Button variant="subtle" color="gray" onClick={() => setDeleteModalOpen(false)}>{common('cancel')}</Button>
          <Button color="red" onClick={handleDelete}>{t('delete')}</Button>
        </Group>
      </Modal>
    </>
  );
}
