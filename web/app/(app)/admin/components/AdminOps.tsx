'use client';

/**
 * Shared primitives for the operator surfaces added by
 * .settings/features/feature-admin-remaining-pages.md.
 *
 * Privacy, referrals, moderation, access, billing, delivery and secrets are
 * all the same three shapes: a stat strip, a bounded table that must disclose
 * truncation, and a destructive action that cannot fire without a reason.
 * Writing those once keeps the reason/audit contract in one place rather than
 * re-implemented (and eventually forgotten) per page.
 */
import { useState } from 'react';
import Link from 'next/link';
import {
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  ScrollArea,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { AdminDrawer } from './AdminDrawer';
import { IconAlertTriangle } from '@tabler/icons-react';
import { textInputStyles, textareaStyles } from '../_theme/formStyles';

export type Tone = 'neutral' | 'positive' | 'warning' | 'danger' | 'info';

export const TONE_COLOR: Record<Tone, string> = {
  neutral: 'rgba(255,255,255,0.9)',
  positive: '#22c55e',
  warning: '#f59e0b',
  danger: '#ef4444',
  info: '#60a5fa',
};

const TONE_BADGE: Record<Tone, string> = {
  neutral: 'gray',
  positive: 'green',
  warning: 'yellow',
  danger: 'red',
  info: 'blue',
};

const SURFACE: React.CSSProperties = {
  background: 'rgba(255,255,255,0.03)',
  border: '1px solid rgba(255,255,255,0.06)',
};

// ─── Page header ──────────────────────────────────────────────────────
export function OpsHeader({
  title,
  description,
  right,
}: {
  title: string;
  description: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
      <Stack gap={2} style={{ flex: 1, minWidth: 260 }}>
        <Title order={2}>{title}</Title>
        <Text size="sm" c="dimmed">
          {description}
        </Text>
      </Stack>
      {right}
    </Group>
  );
}

// ─── Stat strip ───────────────────────────────────────────────────────
export function OpsStat({
  label,
  value,
  sublabel,
  tone = 'neutral',
}: {
  label: string;
  value: string | number | null | undefined;
  sublabel?: React.ReactNode;
  tone?: Tone;
}) {
  const display =
    value === null || value === undefined
      ? '—'
      : typeof value === 'number'
        ? value.toLocaleString()
        : value;
  return (
    <Card padding="sm" style={SURFACE}>
      <Text
        size="10px"
        c="dimmed"
        fw={700}
        style={{ letterSpacing: '0.06em', textTransform: 'uppercase' }}
      >
        {label}
      </Text>
      <Text size="22px" fw={700} mt={2} style={{ color: TONE_COLOR[tone] }}>
        {display}
      </Text>
      {sublabel && (
        <Text size="10px" c="dimmed" mt={1}>
          {sublabel}
        </Text>
      )}
    </Card>
  );
}

export function OpsStatStrip({ children, cols = 4 }: { children: React.ReactNode; cols?: number }) {
  return (
    <SimpleGrid cols={{ base: 2, md: cols }} spacing="sm">
      {children}
    </SimpleGrid>
  );
}

// ─── Card shell ───────────────────────────────────────────────────────
export function OpsCard({
  title,
  subtitle,
  right,
  children,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card padding="md" style={SURFACE}>
      {(title || right) && (
        <Group justify="space-between" align="flex-start" mb="sm" wrap="wrap" gap="xs">
          <Stack gap={2} style={{ minWidth: 0 }}>
            {title && <Title order={5}>{title}</Title>}
            {subtitle && (
              <Text size="xs" c="dimmed">
                {subtitle}
              </Text>
            )}
          </Stack>
          {right}
        </Group>
      )}
      {children}
    </Card>
  );
}

// ─── Bounded table ────────────────────────────────────────────────────
// Every operator query in this feature is `.take(n)`. A table that silently
// renders a truncated page reads as "that's all of them", which is the one
// wrong conclusion an operator can draw here — so truncation is stated.
export function OpsTable({
  head,
  children,
  empty,
  truncated,
  truncatedNote,
  loading,
}: {
  head: React.ReactNode;
  children: React.ReactNode;
  empty: React.ReactNode;
  truncated?: boolean;
  truncatedNote?: string;
  loading?: boolean;
}) {
  const rows = Array.isArray(children) ? children.flat() : children;
  const isEmpty = Array.isArray(rows) ? rows.length === 0 : !rows;
  return (
    <Stack gap="xs">
      <ScrollArea type="auto" offsetScrollbars>
        <Table
          highlightOnHover
          verticalSpacing="xs"
          horizontalSpacing="sm"
          styles={{
            th: {
              fontSize: 10,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: 'rgba(255,255,255,0.45)',
              fontWeight: 700,
              whiteSpace: 'nowrap',
            },
            td: { fontSize: 12, verticalAlign: 'top' },
          }}
        >
          <Table.Thead>{head}</Table.Thead>
          <Table.Tbody>{rows}</Table.Tbody>
        </Table>
      </ScrollArea>
      {loading && (
        <Text size="xs" c="dimmed">
          Loading…
        </Text>
      )}
      {!loading && isEmpty && (
        <Text size="xs" c="dimmed" py="sm">
          {empty}
        </Text>
      )}
      {truncated && (
        <Text size="xs" c="yellow">
          {truncatedNote ??
            'Showing the first page only — the query is bounded. Narrow the filter to see the rest.'}
        </Text>
      )}
    </Stack>
  );
}

/**
 * Owner cell — the account a row concerns, linked to its user record.
 *
 * `/admin/users` deep-links on `?u=<externalId>` (AdminUsers.tsx:62-83). Every
 * operator surface shows an email with nowhere to go, so triage meant copying
 * an address into another tab to answer "who is this and what else have they
 * done". Falls back to the raw id when no email is on file, and renders plain
 * text when there is no id to link — an anonymous row should not look
 * clickable.
 */
export function OpsOwner({
  externalId,
  email,
}: {
  externalId: string | null | undefined;
  email: string | null | undefined;
}) {
  const label = email ?? externalId ?? '—';
  if (!externalId) {
    return (
      <Text size="xs" c="dimmed">
        {label}
      </Text>
    );
  }
  return (
    <Anchor
      component={Link}
      href={`/admin/users?u=${encodeURIComponent(externalId)}`}
      size="xs"
      title={externalId}
    >
      {label}
    </Anchor>
  );
}

export function OpsBadge({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <Badge size="xs" variant="light" color={TONE_BADGE[tone]} style={{ textTransform: 'none' }}>
      {children}
    </Badge>
  );
}

// ─── Reason-gated action dialog ───────────────────────────────────────
// Every destructive operator mutation in this feature takes a mandatory
// reason and writes an audit row. The dialog enforces the client half of
// that contract; the Convex handler enforces the real one.
export function ReasonDialog({
  opened,
  onClose,
  title,
  description,
  confirmLabel,
  confirmWord,
  danger,
  busy,
  error,
  onConfirm,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  /** When set, the operator must type this exact string to enable the button. */
  confirmWord?: string;
  danger?: boolean;
  busy?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');

  const close = () => {
    setReason('');
    setTyped('');
    onClose();
  };

  const reasonOk = reason.trim().length >= 3;
  const wordOk = !confirmWord || typed.trim() === confirmWord;

  return (
    <AdminDrawer
      opened={opened}
      onClose={close}
      title={title}
      size="lg"
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {description}
        </Text>

        {danger && (
          <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
            <Text size="xs">
              This action is recorded in the admin audit log with your account, the timestamp, a
              before/after snapshot, and the reason below.
            </Text>
          </Alert>
        )}

        <Textarea
          label="Reason (required)"
          description="Written to the audit log. Write what a reviewer six months from now would need."
          placeholder="e.g. verified identity by email, DSAR ticket #142"
          minRows={3}
          autosize
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
          styles={textareaStyles}
        />

        {confirmWord && (
          <TextInput
            label={`Type ${confirmWord} to confirm`}
            placeholder={confirmWord}
            value={typed}
            onChange={(e) => setTyped(e.currentTarget.value)}
            styles={textInputStyles}
          />
        )}

        {error && (
          <Text size="xs" c="red">
            {error}
          </Text>
        )}

        <Group justify="flex-end">
          <Button variant="subtle" color="gray" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            color={danger ? 'red' : 'blue'}
            loading={busy}
            disabled={!reasonOk || !wordOk}
            onClick={() => onConfirm(reason.trim())}
          >
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </AdminDrawer>
  );
}

// ─── Formatting helpers ───────────────────────────────────────────────
export function fmtDate(ms: number | null | undefined): string {
  if (!ms) return '—';
  return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
}

export function fmtAge(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return '—';
  const s = Math.max(0, Math.floor((now - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function fmtUsd(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  return `$${(cents / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Empty-state copy for a search, phrased to match what was actually checked.
 *
 * "No results" is a claim about the whole table. These queries read a bounded
 * window, so when that window is full the honest statement is narrower — the
 * record may exist just outside it. Saying so is the difference between an
 * incomplete answer and a wrong one.
 */
export function searchEmptyMessage(opts: {
  noun: string;
  term: string;
  scanned: number;
  bound: number;
}): string {
  const exhaustive = opts.scanned < opts.bound;
  return exhaustive
    ? `No ${opts.noun} match “${opts.term}”. All ${opts.scanned.toLocaleString()} rows were checked.`
    : `No ${opts.noun} match “${opts.term}” in the ${opts.scanned.toLocaleString()} most recent rows — ` +
        `that is the read bound, not the whole table, so an older match would not appear here.`;
}

/** Signed-out / loading gate shared by every ops page. */
export function OpsGate({ signedIn, loading }: { signedIn: boolean; loading: boolean }) {
  if (!signedIn) return <Text c="dimmed">Sign in with an operator account to load this page.</Text>;
  if (loading) return <Text c="dimmed">Loading…</Text>;
  return null;
}
