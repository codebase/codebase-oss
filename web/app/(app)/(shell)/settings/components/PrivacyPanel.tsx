'use client';

import { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
  Textarea,
  ThemeIcon,
  useMantineColorScheme,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconDownload, IconFileExport, IconShieldCheck, IconTrash, IconX } from '@tabler/icons-react';
import { getBackendHttpBase } from '@/lib/backend';

const DELETION_WARNINGS = [
  'Projects and generated app files are reviewed for ownership, published-domain, and recovery impact.',
  'Build sessions, logs, and replay records may be retained where needed for abuse prevention and incident response.',
  'Billing records, invoices, payment disputes, and tax records are retained under Stripe and legal retention rules.',
  'Referral rewards, fraud checks, and payout evidence remain auditable until the ledger window closes.',
  'Credential, API-key, domain, and admin audit logs are retained where security obligations require it.',
];

type DeleteResult = {
  requestId: string;
  status: string;
  requestedAt: number;
  retentionNotice: string;
};

export function PrivacyPanel({ disabled = false }: { disabled?: boolean }) {
  const { colorScheme } = useMantineColorScheme();
  const isDark = colorScheme === 'dark';
  const [exporting, setExporting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [reason, setReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteResult, setDeleteResult] = useState<DeleteResult | null>(null);

  const border = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  const surface = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)';

  const downloadExport = async () => {
    if (disabled) {
      notifications.show({ color: 'yellow', title: 'Sign in required', message: 'Data exports require a signed-in account.' });
      return;
    }
    setExporting(true);
    try {
      const res = await fetch(`${getBackendHttpBase()}/api/settings/export`, {
        credentials: 'include',
      });
      if (!res.ok) throw new Error(await res.text().catch(() => `export failed (${res.status})`));
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `codebase-privacy-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notifications.show({ color: 'green', title: 'Export ready', message: 'Your account snapshot has been downloaded.' });
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Export failed',
        message: error instanceof Error ? error.message : 'Could not create your export.',
      });
    } finally {
      setExporting(false);
    }
  };

  const requestDeletion = async () => {
    if (disabled || confirmation !== 'DELETE') return;
    setDeleting(true);
    try {
      const res = await fetch(`${getBackendHttpBase()}/api/settings/delete-account`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation, reason: reason.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `delete request failed (${res.status})`);
      setDeleteResult(data);
      setDeleteOpen(false);
      setConfirmation('');
      setReason('');
      notifications.show({ color: 'green', title: 'Deletion request queued', message: 'Privacy review is now pending.' });
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Deletion request failed',
        message: error instanceof Error ? error.message : 'Could not queue your deletion request.',
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Stack gap="lg">
      <Alert color="blue" title="GDPR-ready account controls" icon={<IconShieldCheck size={16} />}>
        Export creates a structured account snapshot. Delete account opens a reviewed deletion request so legal,
        billing, referral, project, build, and audit-log obligations are handled before destructive cleanup.
      </Alert>

      <Group align="stretch" grow>
        <Box style={{ padding: 16, borderRadius: 10, border: `1px solid ${border}`, backgroundColor: surface }}>
          <Stack gap="sm">
            <ThemeIcon variant="light" color="blue" size="lg">
              <IconFileExport size={18} />
            </ThemeIcon>
            <Text fw={700}>Data export</Text>
            <Text size="sm" c="dimmed">
              Download account identity, preferences, billing summary, project list, usage counts, domain records,
              API-key metadata, credential counts, referral counts, and prior privacy requests.
            </Text>
            <Button leftSection={<IconDownload size={16} />} onClick={downloadExport} loading={exporting} disabled={disabled}>
              Download JSON export
            </Button>
          </Stack>
        </Box>

        <Box style={{ padding: 16, borderRadius: 10, border: `1px solid ${border}`, backgroundColor: surface }}>
          <Stack gap="sm">
            <ThemeIcon variant="light" color="red" size="lg">
              <IconTrash size={18} />
            </ThemeIcon>
            <Text fw={700}>Delete account</Text>
            <Text size="sm" c="dimmed">
              Queue a privacy review before account cleanup. This protects active projects, billing evidence,
              referral ledgers, and security/audit records from accidental removal.
            </Text>
            <Button color="red" variant="light" leftSection={<IconTrash size={16} />} onClick={() => setDeleteOpen(true)} disabled={disabled}>
              Request deletion
            </Button>
          </Stack>
        </Box>
      </Group>

      <Box style={{ padding: 16, borderRadius: 10, border: `1px solid ${border}`, backgroundColor: surface }}>
        <Text fw={700} mb={8}>Deletion review checklist</Text>
        <Stack gap={6}>
          {DELETION_WARNINGS.map((warning) => (
            <Group key={warning} gap={8} align="flex-start" wrap="nowrap">
              <IconX size={14} color={isDark ? '#f87171' : '#dc2626'} style={{ marginTop: 3, flexShrink: 0 }} />
              <Text size="sm" c="dimmed">{warning}</Text>
            </Group>
          ))}
        </Stack>
      </Box>

      {deleteResult ? (
        <Alert color="green" title="Deletion request pending review">
          Request {deleteResult.requestId} was recorded at {new Date(deleteResult.requestedAt).toLocaleString()}.
          {deleteResult.retentionNotice}
        </Alert>
      ) : null}

      <Modal opened={deleteOpen} onClose={() => setDeleteOpen(false)} title="Request account deletion" centered>
        <Stack gap="md">
          <Alert color="red" title="This starts a reviewed deletion process">
            Type DELETE to confirm. A human or automated privacy worker must still review billing, projects,
            builds, referrals, and audit logs before final cleanup.
          </Alert>
          <TextInput
            label="Confirmation"
            placeholder="DELETE"
            value={confirmation}
            onChange={(event) => setConfirmation(event.currentTarget.value)}
          />
          <Textarea
            label="Reason"
            placeholder="Optional context for the privacy review"
            minRows={3}
            value={reason}
            onChange={(event) => setReason(event.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="subtle" onClick={() => setDeleteOpen(false)}>Cancel</Button>
            <Button color="red" loading={deleting} disabled={confirmation !== 'DELETE'} onClick={requestDeletion}>
              Queue deletion request
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
