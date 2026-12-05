'use client';

import { useRef, useState } from 'react';
import { useQuery, useMutation } from 'convex/react';
import { api } from '@/convex/_generated/api';
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core';
import { AdminDrawer } from '../../components/AdminDrawer';
import { notifications } from '@mantine/notifications';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconCheck,
  IconEdit,
} from '@tabler/icons-react';

type PricingRow = {
  modelId: string;
  provider: string;
  wholesaleInputPerMtok: number;
  wholesaleOutputPerMtok: number;
  retailInputPerMtok: number | null;
  retailOutputPerMtok: number | null;
  markupInputPct: number | null;
  markupOutputPct: number | null;
  tier: string | null;
  hasRetail: boolean;
};

const TIERS = ['commodity', 'workhorse', 'premium', 'captive'];

function formatMoney(n: number | null): string {
  if (n === null) return '—';
  return `$${n.toFixed(3)}`;
}

function formatPct(p: number | null): string {
  if (p === null) return '—';
  return `${(p * 100).toFixed(0)}%`;
}

function markupTone(p: number | null): 'red' | 'orange' | 'green' | 'gray' {
  if (p === null) return 'gray';
  if (p < 0.2) return 'red';
  if (p < 0.4) return 'orange';
  return 'green';
}

export function ModelsTab({ externalId }: { externalId: string }) {
  const rows = useQuery(
    api.admin.pricing.listModels,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as PricingRow[] | undefined;

  const updateRetail = useMutation(api.admin.pricing.updateRetail);

  const [editing, setEditing] = useState<PricingRow | null>(null);
  const [retailIn, setRetailIn] = useState('');
  const [retailOut, setRetailOut] = useState('');
  const [tier, setTier] = useState<string>('workhorse');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openEditor = (row: PricingRow) => {
    setEditing(row);
    setRetailIn(row.retailInputPerMtok?.toString() ?? (row.wholesaleInputPerMtok * 1.6).toFixed(2));
    setRetailOut(row.retailOutputPerMtok?.toString() ?? (row.wholesaleOutputPerMtok * 1.6).toFixed(2));
    setTier(row.tier ?? 'workhorse');
    setReason('');
    setConfirmText('');
  };

  const handleSave = async () => {
    if (!editing || !externalId) return;
    const inVal = parseFloat(retailIn);
    const outVal = parseFloat(retailOut);
    if (isNaN(inVal) || isNaN(outVal)) {
      notifications.show({ color: 'red', title: 'Invalid number', message: 'Retail prices must be numeric.' });
      return;
    }
    if (!reason.trim()) {
      notifications.show({ color: 'red', title: 'Reason required', message: 'Explain why you are changing retail.' });
      return;
    }

    const prior = {
      retailInputPerMtok: editing.retailInputPerMtok,
      retailOutputPerMtok: editing.retailOutputPerMtok,
      tier: editing.tier,
      hasRetail: editing.hasRetail,
    };
    const modelId = editing.modelId;

    setSaving(true);
    try {
      await updateRetail({
        callerExternalId: externalId,
        modelId,
        retailInputPerMtok: inVal,
        retailOutputPerMtok: outVal,
        tier,
        reason: reason.trim(),
      });

      const canUndo = prior.hasRetail && prior.retailInputPerMtok !== null && prior.retailOutputPerMtok !== null;
      const id = notifications.show({
        color: 'teal',
        title: 'Saved',
        message: (
          <Group gap={8}>
            <Text size="sm">{modelId} retail updated.</Text>
            {canUndo && (
              <Button
                size="xs"
                variant="subtle"
                color="blue"
                leftSection={<IconArrowBackUp size={12} />}
                onClick={async () => {
                  if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
                  try {
                    await updateRetail({
                      callerExternalId: externalId,
                      modelId,
                      retailInputPerMtok: prior.retailInputPerMtok!,
                      retailOutputPerMtok: prior.retailOutputPerMtok!,
                      tier: prior.tier ?? 'workhorse',
                      reason: `undo of prior retail change (${reason.trim()})`,
                    });
                    notifications.update({
                      id,
                      color: 'gray',
                      title: 'Reverted',
                      message: `${modelId} retail restored.`,
                      autoClose: 4000,
                    });
                  } catch (err) {
                    notifications.show({
                      color: 'red',
                      title: 'Undo failed',
                      message: err instanceof Error ? err.message : 'unknown error',
                    });
                  }
                }}
              >
                Undo
              </Button>
            )}
          </Group>
        ),
        autoClose: canUndo ? 30000 : 4000,
      });
      setEditing(null);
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

  const previewMarkupIn =
    editing && editing.wholesaleInputPerMtok > 0
      ? (parseFloat(retailIn || '0') - editing.wholesaleInputPerMtok) / editing.wholesaleInputPerMtok
      : null;
  const previewMarkupOut =
    editing && editing.wholesaleOutputPerMtok > 0
      ? (parseFloat(retailOut || '0') - editing.wholesaleOutputPerMtok) / editing.wholesaleOutputPerMtok
      : null;

  const marginWarning =
    (previewMarkupIn !== null && previewMarkupIn < 0.2) ||
    (previewMarkupOut !== null && previewMarkupOut < 0.2);
  const marginDanger =
    editing &&
    (parseFloat(retailIn || '0') < editing.wholesaleInputPerMtok ||
      parseFloat(retailOut || '0') < editing.wholesaleOutputPerMtok);
  const isRetailCut =
    editing &&
    editing.hasRetail &&
    ((editing.retailInputPerMtok !== null && parseFloat(retailIn || '0') < editing.retailInputPerMtok) ||
      (editing.retailOutputPerMtok !== null && parseFloat(retailOut || '0') < editing.retailOutputPerMtok));
  const requiresTypedConfirm = Boolean(marginWarning || isRetailCut);
  const typedConfirmOk = !requiresTypedConfirm || confirmText.trim() === (editing?.modelId ?? '');

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        Wholesale (what we pay providers) vs retail (what users are charged). Retail cuts and sub-20%
        markups require typing the model id to confirm. Saves include a 30-second undo.
      </Text>

      {rows === undefined && <Text c="dimmed">Loading…</Text>}
      {rows && rows.length === 0 && <Text c="dimmed">No models in modelPricing yet.</Text>}

      {rows && rows.length > 0 && (
        <Box style={{ overflowX: 'auto' }}>
          <Table striped highlightOnHover withTableBorder style={{ minWidth: 1000 }}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Model</Table.Th>
                <Table.Th>Provider</Table.Th>
                <Table.Th>Tier</Table.Th>
                <Table.Th>Wholesale in/out</Table.Th>
                <Table.Th>Retail in/out</Table.Th>
                <Table.Th>Markup in/out</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => {
                const missing = !r.hasRetail;
                return (
                  <Table.Tr key={r.modelId}>
                    <Table.Td>
                      <Text size="sm" fw={500} ff="monospace">
                        {r.modelId}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {r.provider}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {r.tier ? (
                        <Badge size="xs" variant="light">
                          {r.tier}
                        </Badge>
                      ) : (
                        <Text size="xs" c="dimmed">
                          —
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" ff="monospace" c="dimmed">
                        {formatMoney(r.wholesaleInputPerMtok)} / {formatMoney(r.wholesaleOutputPerMtok)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      {missing ? (
                        <Tooltip label="No retail pricing — pass-through, 0% margin">
                          <Badge color="orange" variant="light" leftSection={<IconAlertTriangle size={10} />}>
                            missing
                          </Badge>
                        </Tooltip>
                      ) : (
                        <Text size="xs" ff="monospace">
                          {formatMoney(r.retailInputPerMtok)} / {formatMoney(r.retailOutputPerMtok)}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {missing ? (
                        <Text size="xs" c="dimmed">
                          —
                        </Text>
                      ) : (
                        <Group gap={4}>
                          <Badge size="xs" color={markupTone(r.markupInputPct)} variant="light">
                            in {formatPct(r.markupInputPct)}
                          </Badge>
                          <Badge size="xs" color={markupTone(r.markupOutputPct)} variant="light">
                            out {formatPct(r.markupOutputPct)}
                          </Badge>
                        </Group>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Button size="xs" variant="subtle" leftSection={<IconEdit size={12} />} onClick={() => openEditor(r)}>
                        Edit
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Box>
      )}

      <AdminDrawer
        opened={!!editing}
        onClose={() => setEditing(null)}
        title={editing ? `Edit retail: ${editing.modelId}` : ''}
        size="md"
      >
        {editing && (
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              Wholesale (fixed, edit via updateWholesale):{' '}
              <code>
                {formatMoney(editing.wholesaleInputPerMtok)} / {formatMoney(editing.wholesaleOutputPerMtok)}
              </code>
            </Text>
            <Group grow>
              <TextInput
                label="Retail input $/Mtok"
                value={retailIn}
                onChange={(e) => setRetailIn(e.currentTarget.value)}
              />
              <TextInput
                label="Retail output $/Mtok"
                value={retailOut}
                onChange={(e) => setRetailOut(e.currentTarget.value)}
              />
            </Group>
            <Select
              label="Tier"
              value={tier}
              onChange={(v) => setTier(v ?? 'workhorse')}
              data={TIERS}
            />
            <Group>
              <Badge color={markupTone(previewMarkupIn)} variant="light">
                markup in: {formatPct(previewMarkupIn)}
              </Badge>
              <Badge color={markupTone(previewMarkupOut)} variant="light">
                markup out: {formatPct(previewMarkupOut)}
              </Badge>
            </Group>
            {marginDanger && (
              <Text size="xs" c="red.6" fw={600}>
                <IconAlertTriangle size={12} style={{ verticalAlign: 'middle' }} /> Retail below wholesale —
                backend will reject.
              </Text>
            )}
            {marginWarning && !marginDanger && (
              <Text size="xs" c="orange.6">
                Markup under 20% — consider if intentional.
              </Text>
            )}
            <TextInput
              label="Reason (audit-logged)"
              placeholder="why are you changing this?"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              required
            />
            {requiresTypedConfirm && !marginDanger && (
              <Alert color="orange" variant="light" icon={<IconAlertTriangle size={14} />}>
                <Stack gap="xs">
                  <Text size="xs">
                    {isRetailCut ? `Retail cut vs current price.` : `Markup under 20%.`} Type{' '}
                    <code>{editing.modelId}</code> to confirm.
                  </Text>
                  <TextInput
                    size="xs"
                    placeholder={editing.modelId}
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.currentTarget.value)}
                    aria-label="Type model id to confirm"
                  />
                </Stack>
              </Alert>
            )}
            <Group justify="flex-end">
              <Button variant="subtle" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                leftSection={<IconCheck size={14} />}
                onClick={handleSave}
                loading={saving}
                disabled={marginDanger || !reason.trim() || !typedConfirmOk}
              >
                Save retail
              </Button>
            </Group>
          </Stack>
        )}
      </AdminDrawer>
    </Stack>
  );
}
