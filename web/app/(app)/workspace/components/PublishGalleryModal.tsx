'use client';

import { Button, Group, Modal, Stack, Text, TextInput, Textarea } from '@mantine/core';

/**
 * Confirms a gallery publish. Publishing makes the project public, so it is
 * never a one-click action; the title and description also land here instead
 * of silently defaulting to the app name.
 */
export function PublishGalleryModal({
  opened,
  onClose,
  title,
  onTitleChange,
  description,
  onDescriptionChange,
  publishing,
  onConfirm,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  onTitleChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  publishing: boolean;
  onConfirm: () => void;
}) {
  return (
    <Modal opened={opened} onClose={onClose} title="Publish to the gallery" size="md" centered>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          Anyone will be able to see and remix this project. You can unpublish it later.
        </Text>
        <TextInput
          label="Title"
          value={title}
          onChange={(event) => onTitleChange(event.currentTarget.value)}
          maxLength={120}
          required
        />
        <Textarea
          label="Description"
          value={description}
          onChange={(event) => onDescriptionChange(event.currentTarget.value)}
          maxLength={500}
          autosize
          minRows={2}
        />
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose} disabled={publishing}>Cancel</Button>
          <Button onClick={onConfirm} loading={publishing} disabled={!title.trim()}>
            Publish
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
