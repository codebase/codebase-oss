'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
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
  Title,
} from '@mantine/core';
import { AdminDrawer } from '../../components/AdminDrawer';
import { approxBuilds } from '@/app/(app)/pricing/_lib/config';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconCheck,
  IconEdit,
  IconPlus,
  IconStarFilled,
  IconTrash,
  IconUsers,
} from '@tabler/icons-react';

type PlanRow = {
  _id: string;
  planId: string;
  name: string;
  priceCents: number;
  monthlyCredits: number;
  priceMonthlyFounderCents?: number;
  priceMonthlyFullCents?: number;
  priceAnnualFounderCents?: number;
  priceAnnualFullCents?: number;
  activeProjectCap?: number;
  slotCap?: number;
  slotsFilled?: number;
  cta?: string;
  note?: string;
  highlighted?: boolean;
  isVisible?: boolean;
  isTeam?: boolean;
  sortOrder?: number;
  features?: Array<{ label: string; wip?: string }>;
};

function formatCents(c: number | undefined | null): string {
  if (c === undefined || c === null) return '—';
  return `$${(c / 100).toFixed(2)}`;
}

function unlimitedOrNum(n: number | undefined | null): string {
  if (n === undefined || n === null) return '—';
  if (n === -1) return 'Unlimited';
  return n.toLocaleString();
}

type EditorState = {
  mode: 'create' | 'edit';
  draft: Partial<PlanRow>;
};

const EMPTY_DRAFT: Partial<PlanRow> = {
  planId: '',
  name: '',
  priceCents: 0,
  monthlyCredits: 0,
  priceMonthlyFounderCents: 0,
  priceMonthlyFullCents: 0,
  priceAnnualFounderCents: 0,
  priceAnnualFullCents: 0,
  activeProjectCap: 0,
  slotCap: 0,
  slotsFilled: 0,
  cta: 'Subscribe',
  note: '',
  highlighted: false,
  isVisible: true,
  isTeam: false,
  sortOrder: 100,
  features: [],
};

export function PlansTab({ externalId }: { externalId: string }) {
  const plans = useQuery(
    api.admin.plans.list,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as PlanRow[] | undefined;
  const readOnly = !externalId;

  const upsert = useMutation(api.admin.plans.upsert);
  const remove = useMutation(api.admin.plans.remove);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<PlanRow | null>(null);

  const openCreate = () => {
    setEditor({ mode: 'create', draft: { ...EMPTY_DRAFT } });
    setReason('');
  };

  const openEdit = (p: PlanRow) => {
    setEditor({ mode: 'edit', draft: { ...p } });
    setReason('');
  };

  const updateDraft = (patch: Partial<PlanRow>) => {
    setEditor((e) => (e ? { ...e, draft: { ...e.draft, ...patch } } : e));
  };

  const updateFeature = (idx: number, patch: Partial<{ label: string; wip?: string }>) => {
    setEditor((e) => {
      if (!e) return e;
      const features = [...(e.draft.features ?? [])];
      const existing = features[idx] ?? { label: '' };
      features[idx] = { ...existing, ...patch, label: patch.label ?? existing.label };
      return { ...e, draft: { ...e.draft, features } };
    });
  };

  const addFeature = () => {
    setEditor((e) => {
      if (!e) return e;
      const features = [...(e.draft.features ?? []), { label: '' }];
      return { ...e, draft: { ...e.draft, features } };
    });
  };

  const removeFeature = (idx: number) => {
    setEditor((e) => {
      if (!e) return e;
      const features = (e.draft.features ?? []).filter((_, i) => i !== idx);
      return { ...e, draft: { ...e.draft, features } };
    });
  };

  const handleSave = async () => {
    if (!editor || !externalId) return;
    const d = editor.draft;
    if (!d.planId?.trim()) {
      notifications.show({ color: 'red', title: 'planId required', message: 'Short lowercase ID.' });
      return;
    }
    if (!d.name?.trim()) {
      notifications.show({ color: 'red', title: 'name required', message: '' });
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
        planId: d.planId,
        name: d.name,
        priceCents: d.priceCents ?? 0,
        monthlyCredits: d.monthlyCredits ?? 0,
        priceMonthlyFounderCents: d.priceMonthlyFounderCents,
        priceMonthlyFullCents: d.priceMonthlyFullCents,
        priceAnnualFounderCents: d.priceAnnualFounderCents,
        priceAnnualFullCents: d.priceAnnualFullCents,
        activeProjectCap: d.activeProjectCap,
        slotCap: d.slotCap,
        slotsFilled: d.slotsFilled,
        cta: d.cta,
        note: d.note,
        highlighted: d.highlighted,
        isVisible: d.isVisible,
        isTeam: d.isTeam,
        sortOrder: d.sortOrder,
        features: (d.features ?? []).filter((f) => f.label.trim().length > 0),
        reason: reason.trim(),
      });
      notifications.show({ color: 'teal', title: 'Saved', message: `${d.planId} updated.` });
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

  const handleDelete = async () => {
    if (!confirmDelete || !externalId || !reason.trim()) return;
    setSaving(true);
    try {
      await remove({ callerExternalId: externalId, planId: confirmDelete.planId, reason: reason.trim() });
      notifications.show({ color: 'teal', title: 'Deleted', message: `${confirmDelete.planId} removed.` });
      setConfirmDelete(null);
      setReason('');
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          Prices, monthly credit grants, and copy for the public /pricing page. A plan grants credits only (1 credit = $0.001 retail). Changes are live after save.
        </Text>
        <Button
          size="xs"
          leftSection={<IconPlus size={14} />}
          onClick={openCreate}
          disabled={readOnly}
          title={readOnly ? 'Sign in as an admin to edit plans.' : undefined}
        >
          New plan
        </Button>
      </Group>

      {plans === undefined && <Text c="dimmed">Loading…</Text>}
      {plans && plans.length === 0 && (
        <Text c="dimmed">No plans yet. Seed defaults via `plans:seed` or click New plan.</Text>
      )}

      {plans && plans.length > 0 && (
        <Box style={{ overflowX: 'auto' }}>
          <Table striped highlightOnHover withTableBorder style={{ minWidth: 1100 }}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Plan</Table.Th>
                <Table.Th>Monthly (founder / full)</Table.Th>
                <Table.Th>Annual (founder / full)</Table.Th>
                <Table.Th>Credits / mo</Table.Th>
                <Table.Th>≈ Builds / mo</Table.Th>
                <Table.Th>Projects</Table.Th>
                <Table.Th>Founder slots</Table.Th>
                <Table.Th>Flags</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {plans.map((p) => (
                <Table.Tr key={p._id}>
                  <Table.Td>
                    <Stack gap={0}>
                      <Group gap={6}>
                        {p.highlighted && <IconStarFilled size={12} color="#fbbf24" />}
                        <Text size="sm" fw={500}>
                          {p.name}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed" ff="monospace">
                        {p.planId}
                      </Text>
                    </Stack>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" ff="monospace">
                      {formatCents(p.priceMonthlyFounderCents)} / {formatCents(p.priceMonthlyFullCents)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" ff="monospace">
                      {formatCents(p.priceAnnualFounderCents)} / {formatCents(p.priceAnnualFullCents)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{p.monthlyCredits.toLocaleString()}</Table.Td>
                  <Table.Td>~{approxBuilds(p.monthlyCredits).toLocaleString()}</Table.Td>
                  <Table.Td>{unlimitedOrNum(p.activeProjectCap)}</Table.Td>
                  <Table.Td>
                    {p.slotCap ? (
                      <Group gap={4}>
                        <IconUsers size={12} />
                        <Text size="xs">
                          {(p.slotsFilled ?? 0).toLocaleString()} / {p.slotCap.toLocaleString()}
                        </Text>
                      </Group>
                    ) : (
                      <Text size="xs" c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      {p.isVisible === false && (
                        <Badge size="xs" color="gray" variant="light">
                          hidden
                        </Badge>
                      )}
                      {p.isTeam && (
                        <Badge size="xs" color="blue" variant="light">
                          team
                        </Badge>
                      )}
                      {p.highlighted && (
                        <Badge size="xs" color="yellow" variant="light">
                          highlight
                        </Badge>
                      )}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      <ActionIcon variant="subtle" size="sm" onClick={() => openEdit(p)}>
                        <IconEdit size={14} />
                      </ActionIcon>
                      <ActionIcon
                        variant="subtle"
                        size="sm"
                        color="red"
                        onClick={() => {
                          setConfirmDelete(p);
                          setReason('');
                        }}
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

      {/* ─── Editor modal ──────────────────────────────────────────────── */}
      <AdminDrawer
        opened={!!editor}
        onClose={() => setEditor(null)}
        title={
          editor
            ? editor.mode === 'create'
              ? 'New plan'
              : `Edit plan: ${editor.draft.name ?? ''}`
            : ''
        }
        size="xl"
      >
        {editor && (
          <Stack gap="md">
            <Group grow>
              <TextInput
                label="Plan ID"
                description="Short lowercase key — matches userCredits.planId"
                value={editor.draft.planId ?? ''}
                onChange={(e) => updateDraft({ planId: e.currentTarget.value })}
                disabled={editor.mode === 'edit'}
              />
              <TextInput
                label="Display name"
                value={editor.draft.name ?? ''}
                onChange={(e) => updateDraft({ name: e.currentTarget.value })}
              />
            </Group>

            <Title order={5}>Prices (cents)</Title>
            <Group grow>
              <NumberInput
                label="Monthly founder ¢"
                value={editor.draft.priceMonthlyFounderCents ?? 0}
                onChange={(v) => updateDraft({ priceMonthlyFounderCents: Number(v) })}
              />
              <NumberInput
                label="Monthly full ¢"
                value={editor.draft.priceMonthlyFullCents ?? 0}
                onChange={(v) => updateDraft({ priceMonthlyFullCents: Number(v) })}
              />
              <NumberInput
                label="Annual founder ¢/mo"
                value={editor.draft.priceAnnualFounderCents ?? 0}
                onChange={(v) => updateDraft({ priceAnnualFounderCents: Number(v) })}
              />
              <NumberInput
                label="Annual full ¢/mo"
                value={editor.draft.priceAnnualFullCents ?? 0}
                onChange={(v) => updateDraft({ priceAnnualFullCents: Number(v) })}
              />
            </Group>
            <NumberInput
              label="priceCents (legacy billing path)"
              description="Used by userCredits + debit path — must match monthly full price unless tier is custom"
              value={editor.draft.priceCents ?? 0}
              onChange={(v) => updateDraft({ priceCents: Number(v) })}
            />

            <Title order={5}>Credits & projects</Title>
            <Group grow>
              <NumberInput
                label="monthlyCredits"
                description={`Credit grant each billing period — about ${approxBuilds(editor.draft.monthlyCredits ?? 0).toLocaleString()} Auto builds`}
                value={editor.draft.monthlyCredits ?? 0}
                onChange={(v) => updateDraft({ monthlyCredits: Number(v) })}
              />
              <NumberInput
                label="activeProjectCap"
                description="-1 = unlimited"
                value={editor.draft.activeProjectCap ?? 0}
                onChange={(v) => updateDraft({ activeProjectCap: Number(v) })}
              />
            </Group>

            <Title order={5}>Founder slots</Title>
            <Group grow>
              <NumberInput
                label="slotCap"
                description="0 = no slot cap"
                value={editor.draft.slotCap ?? 0}
                onChange={(v) => updateDraft({ slotCap: Number(v) })}
              />
              <NumberInput
                label="slotsFilled"
                value={editor.draft.slotsFilled ?? 0}
                onChange={(v) => updateDraft({ slotsFilled: Number(v) })}
              />
            </Group>

            <Title order={5}>Display</Title>
            <Group grow>
              <TextInput
                label="CTA label"
                value={editor.draft.cta ?? ''}
                onChange={(e) => updateDraft({ cta: e.currentTarget.value })}
              />
              <NumberInput
                label="sortOrder"
                value={editor.draft.sortOrder ?? 100}
                onChange={(v) => updateDraft({ sortOrder: Number(v) })}
              />
            </Group>
            <Textarea
              label="Note (under the card)"
              minRows={2}
              value={editor.draft.note ?? ''}
              onChange={(e) => updateDraft({ note: e.currentTarget.value })}
            />
            <Group>
              <Checkbox
                label="Highlighted"
                checked={!!editor.draft.highlighted}
                onChange={(e) => updateDraft({ highlighted: e.currentTarget.checked })}
              />
              <Checkbox
                label="Visible on /pricing"
                checked={editor.draft.isVisible !== false}
                onChange={(e) => updateDraft({ isVisible: e.currentTarget.checked })}
              />
              <Checkbox
                label="Team tier"
                checked={!!editor.draft.isTeam}
                onChange={(e) => updateDraft({ isTeam: e.currentTarget.checked })}
              />
            </Group>

            <Title order={5}>Feature bullets</Title>
            <Stack gap="xs">
              {(editor.draft.features ?? []).map((f, idx) => (
                <Group key={idx} align="flex-start">
                  <TextInput
                    placeholder="Feature label"
                    style={{ flex: 1 }}
                    value={f.label}
                    onChange={(e) => updateFeature(idx, { label: e.currentTarget.value })}
                  />
                  <TextInput
                    placeholder="WIP tooltip (optional)"
                    style={{ flex: 2 }}
                    value={f.wip ?? ''}
                    onChange={(e) =>
                      updateFeature(idx, { wip: e.currentTarget.value || undefined })
                    }
                  />
                  <ActionIcon variant="subtle" color="red" onClick={() => removeFeature(idx)}>
                    <IconTrash size={14} />
                  </ActionIcon>
                </Group>
              ))}
              <Button size="xs" variant="subtle" leftSection={<IconPlus size={12} />} onClick={addFeature}>
                Add feature
              </Button>
            </Stack>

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
                Save plan
              </Button>
            </Group>
          </Stack>
        )}
      </AdminDrawer>

      {/* ─── Delete confirm ───────────────────────────────────────────── */}
      <AdminDrawer
        opened={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title={`Delete plan: ${confirmDelete?.planId}`}
        size="sm"
      >
        {confirmDelete && (
          <Stack gap="sm">
            <Text size="sm" c="red.6">
              <IconAlertTriangle size={14} style={{ verticalAlign: 'middle' }} /> This removes the plan row.
              Existing userCredits pointing at this planId will still resolve until their next billing period.
            </Text>
            <TextInput
              label="Reason (audit-logged)"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              required
            />
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setConfirmDelete(null)}>
                Cancel
              </Button>
              <Button color="red" onClick={handleDelete} loading={saving} disabled={!reason.trim()}>
                Delete
              </Button>
            </Group>
          </Stack>
        )}
      </AdminDrawer>
    </Stack>
  );
}
