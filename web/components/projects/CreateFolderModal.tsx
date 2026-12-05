'use client';

import { Modal, TextInput, Button, Group, useMantineColorScheme } from '@mantine/core';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';

interface CreateFolderModalProps {
  opened: boolean;
  onClose: () => void;
  userId: string;
  parentId?: string;
}

export function CreateFolderModal({ opened, onClose, userId, parentId }: CreateFolderModalProps) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('projects.folders');
  const common = useTranslations('common');
  const isDark = colorScheme === 'dark';
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const createFolder = useMutation(api.folders.create);

  const handleCreate = async () => {
    if (!name.trim()) return;
    setLoading(true);
    try {
      await createFolder({
        name: name.trim(),
        userId,
        parentId: parentId,
      });
      setName('');
      onClose();
    } catch (err) {
      console.error('Failed to create folder:', err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('newFolder')}
      size="sm"
      centered
      styles={{
        header: { backgroundColor: isDark ? '#141414' : '#fff' },
        body: { backgroundColor: isDark ? '#141414' : '#fff' },
        content: { borderRadius: 12 },
      }}
    >
      <TextInput
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        placeholder={t('folderName')}
        mb={16}
        autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter') handleCreate(); }}
        styles={{
          input: {
            backgroundColor: isDark ? '#0c0c0c' : '#eef0f4',
            border: `1px solid ${isDark ? '#2a2a2a' : '#e5e5e5'}`,
            borderRadius: 8,
          },
        }}
      />
      <Group justify="flex-end">
        <Button variant="subtle" color="gray" onClick={onClose}>{common('cancel')}</Button>
        <Button onClick={handleCreate} loading={loading} color="blue" disabled={!name.trim()}>
          {t('create')}
        </Button>
      </Group>
    </Modal>
  );
}
