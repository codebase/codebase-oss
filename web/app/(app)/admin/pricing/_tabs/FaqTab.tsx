'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Checkbox,
  Group,
  NumberInput,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { AdminDrawer } from '../../components/AdminDrawer';
import { notifications } from '@mantine/notifications';
import {
  IconArrowDown,
  IconArrowUp,
  IconCheck,
  IconEdit,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';

type FaqRow = {
  _id: Id<'pricingFaq'>;
  question: string;
  answer: string;
  sortOrder: number;
  isActive: boolean;
};

type EditorState = {
  mode: 'create' | 'edit';
  draft: Partial<FaqRow>;
};

export function FaqTab({ externalId }: { externalId: string }) {
  const rows = useQuery(
    api.admin.pricingConfig.faqList,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as FaqRow[] | undefined;

  const upsert = useMutation(api.admin.pricingConfig.faqUpsert);
  const remove = useMutation(api.admin.pricingConfig.faqDelete);
  const reorder = useMutation(api.admin.pricingConfig.faqReorder);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const nextSort = rows && rows.length > 0 ? Math.max(...rows.map((r) => r.sortOrder)) + 10 : 10;

  const openCreate = () => {
    setEditor({
      mode: 'create',
      draft: { question: '', answer: '', sortOrder: nextSort, isActive: true },
    });
    setReason('');
  };

  const openEdit = (r: FaqRow) => {
    setEditor({ mode: 'edit', draft: { ...r } });
    setReason('');
  };

  const move = async (row: FaqRow, direction: 'up' | 'down') => {
    if (!rows) return;
    const sorted = [...rows].sort((a, b) => a.sortOrder - b.sortOrder);
    const idx = sorted.findIndex((r) => r._id === row._id);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= sorted.length) return;
    const other = sorted[swapIdx];
    if (!other) return;
    try {
      await reorder({
        callerExternalId: externalId,
        order: [
          { id: row._id, sortOrder: other.sortOrder },
          { id: other._id, sortOrder: row.sortOrder },
        ],
        reason: `reorder via admin UI (${direction})`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Reorder failed',
        message: err instanceof Error ? err.message : 'unknown error',
      });
    }
  };

  const handleSave = async () => {
    if (!editor || !externalId) return;
    const d = editor.draft;
    if (!d.question?.trim() || !d.answer?.trim()) {
      notifications.show({ color: 'red', title: 'Missing fields', message: 'Question and answer required.' });
      return;
    }
    if (!reason.trim()) {
      notifications.show({ color: 'red', title: 'Reason required', message: 'Audit log needs a reason.' });
      return;
    }
    setSaving(true);
    try {
      await upsert({
        callerExternalId: externalId,
        id: (d as FaqRow)._id,
        question: d.question,
        answer: d.answer,
        sortOrder: d.sortOrder ?? nextSort,
        isActive: d.isActive ?? true,
        reason: reason.trim(),
      });
      notifications.show({ color: 'teal', title: 'Saved', message: 'FAQ entry saved.' });
      setEditor(null);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (r: FaqRow) => {
    const why = window.prompt(`Delete "${r.question.slice(0, 50)}…" — reason for audit log?`);
    if (!why || !why.trim()) return;
    try {
      await remove({ callerExternalId: externalId, id: r._id, reason: why.trim() });
      notifications.show({ color: 'teal', title: 'Deleted', message: 'FAQ entry removed.' });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'unknown error',
      });
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          Ordered FAQ entries shown on /pricing. Toggle isActive to hide without deleting.
        </Text>
        <Button size="xs" leftSection={<IconPlus size={14} />} onClick={openCreate}>
          New FAQ
        </Button>
      </Group>

      {rows === undefined && <Text c="dimmed">Loading…</Text>}
      {rows && rows.length === 0 && (
        <Text c="dimmed">No FAQ entries. Seed defaults via `plans:seedPricingDefaults`.</Text>
      )}

      {rows && rows.length > 0 && (
        <Box style={{ overflowX: 'auto' }}>
          <Table striped highlightOnHover withTableBorder>
            <Table.Thead>
              <Table.Tr>
                <Table.Th style={{ width: 50 }}>Order</Table.Th>
                <Table.Th>Question</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {[...rows]
                .sort((a, b) => a.sortOrder - b.sortOrder)
                .map((r, idx, arr) => (
                  <Table.Tr key={r._id}>
                    <Table.Td>
                      <Group gap={2}>
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          disabled={idx === 0}
                          onClick={() => move(r, 'up')}
                        >
                          <IconArrowUp size={12} />
                        </ActionIcon>
                        <ActionIcon
                          size="sm"
                          variant="subtle"
                          disabled={idx === arr.length - 1}
                          onClick={() => move(r, 'down')}
                        >
                          <IconArrowDown size={12} />
                        </ActionIcon>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Stack gap={0}>
                        <Text size="sm" fw={500}>
                          {r.question}
                        </Text>
                        <Text size="xs" c="dimmed" lineClamp={2}>
                          {r.answer}
                        </Text>
                      </Stack>
                    </Table.Td>
                    <Table.Td>
                      {r.isActive ? (
                        <Badge size="xs" color="teal" variant="light">
                          active
                        </Badge>
                      ) : (
                        <Badge size="xs" color="gray" variant="light">
                          hidden
                        </Badge>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4}>
                        <ActionIcon variant="subtle" size="sm" onClick={() => openEdit(r)}>
                          <IconEdit size={14} />
                        </ActionIcon>
                        <ActionIcon
                          variant="subtle"
                          size="sm"
                          color="red"
                          onClick={() => handleDelete(r)}
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
            </Table.Tbody>
          </Table>
        </Box>
      )}

      <AdminDrawer
        opened={!!editor}
        onClose={() => setEditor(null)}
        title={editor ? (editor.mode === 'create' ? 'New FAQ entry' : 'Edit FAQ entry') : ''}
        size="lg"
      >
        {editor && (
          <Stack gap="md">
            <TextInput
              label="Question"
              value={editor.draft.question ?? ''}
              onChange={(e) =>
                setEditor({
                  ...editor,
                  draft: { ...editor.draft, question: e.currentTarget.value },
                })
              }
            />
            <Textarea
              label="Answer"
              minRows={4}
              autosize
              value={editor.draft.answer ?? ''}
              onChange={(e) =>
                setEditor({
                  ...editor,
                  draft: { ...editor.draft, answer: e.currentTarget.value },
                })
              }
            />
            <Group grow>
              <NumberInput
                label="Sort order"
                value={editor.draft.sortOrder ?? nextSort}
                onChange={(v) =>
                  setEditor({ ...editor, draft: { ...editor.draft, sortOrder: Number(v) } })
                }
              />
              <Checkbox
                label="Active"
                checked={editor.draft.isActive ?? true}
                onChange={(e) =>
                  setEditor({
                    ...editor,
                    draft: { ...editor.draft, isActive: e.currentTarget.checked },
                  })
                }
              />
            </Group>
            <TextInput
              label="Reason (audit-logged)"
              placeholder="why are you changing this?"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              required
            />
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setEditor(null)}>
                Cancel
              </Button>
              <Button leftSection={<IconCheck size={14} />} onClick={handleSave} loading={saving}>
                Save
              </Button>
            </Group>
          </Stack>
        )}
      </AdminDrawer>
    </Stack>
  );
}
