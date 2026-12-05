'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Badge,
  Box,
  Button,
  Card,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { AdminDrawer } from './AdminDrawer';
import { notifications } from '@mantine/notifications';
import { IconShieldCheck, IconUserPlus, IconCrown, IconShield, IconUser, IconFlask, IconBug } from '@tabler/icons-react';
import { AdminStatCard as StatCard } from './AdminStatCard';

type Row = {
  externalId: string;
  email: string | null;
  name: string | null;
  role: string;
  source: 'user' | 'qa-usage';
  userConvexId: string | null;
  createdAt: number | null;
  last30d: {
    buildCount: number;
    totalCostMicrodollars: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    lastActiveAt: number | null;
  };
};

const ROLE_OPTIONS = ['founder', 'admin', 'staff', 'qa', 'tester'] as const;

function roleColor(r: string) {
  if (r === 'founder') return 'grape';
  if (r === 'admin') return 'orange';
  if (r === 'staff') return 'blue';
  if (r === 'qa') return 'teal';
  if (r === 'tester') return 'gray';
  return 'gray';
}

export function AdminAdmins() {
  const externalId = useAdminCallerId();

  const [role, setRole] = useState<string | null>(null);
  const [invite, setInvite] = useState(false);
  const [assign, setAssign] = useState<Row | null>(null);

  const rows = useQuery(
    api.admin.admins.list,
    externalId ? { callerExternalId: externalId, role: role ?? undefined } : 'skip',
  ) as Row[] | undefined;

  const summary = useQuery(
    api.admin.admins.summary,
    externalId ? { callerExternalId: externalId } : 'skip',
  );

  const totalCostMd = (rows ?? []).reduce((s, r) => s + r.last30d.totalCostMicrodollars, 0);

  const counts = (summary?.counts ?? {}) as Record<string, number>;
  const qaTokenOnly = summary?.qaTokenOnly ?? 0;

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Operations · Admins</Title>
        <Text size="sm" c="dimmed">
          Operators, QA testers, and testers. QA rows without a user account come from token-based
          sessions (<code>QA_TOKEN</code>).
        </Text>
      </div>

      <SimpleGrid cols={{ base: 2, md: 5 }} spacing="sm">
        <StatCard icon={<IconCrown size={14} />} label="Founders" value={counts.founder} signedIn={!!externalId} tone="grape" />
        <StatCard icon={<IconShield size={14} />} label="Admins" value={counts.admin} signedIn={!!externalId} tone="orange" />
        <StatCard icon={<IconUser size={14} />} label="Staff" value={counts.staff} signedIn={!!externalId} tone="blue" />
        <StatCard icon={<IconFlask size={14} />} label="QA" value={counts.qa} signedIn={!!externalId} tone="teal" sublabel={qaTokenOnly ? `+${qaTokenOnly} token-only` : undefined} />
        <StatCard icon={<IconBug size={14} />} label="Testers" value={counts.tester} signedIn={!!externalId} tone="gray" />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="sm">
        <Card padding="md" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <Title order={6} mb={6}>Tracked roles</Title>
          <SimpleGrid cols={1} spacing={6}>
            <RoleRow icon={<IconCrown size={12} />} name="founder" desc="Full control; the only role that may ban, reassign roles, or edit audit sinks." />
            <RoleRow icon={<IconShield size={12} />} name="admin" desc="Operator access to pricing, levers, users, abuse, and credits." />
            <RoleRow icon={<IconUser size={12} />} name="staff" desc="Same reads as admin; credit grants and plan changes, no ban." />
            <RoleRow icon={<IconFlask size={12} />} name="qa" desc={`Tracked for spend + build rollups. Accepts ${'QA_TOKEN'} session cookies.`} />
            <RoleRow icon={<IconBug size={12} />} name="tester" desc="Bucketed separately so tester traffic never contaminates customer metrics." />
          </SimpleGrid>
        </Card>
        <Card padding="md" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
          <Title order={6} mb={6}>Operations on this page</Title>
          <SimpleGrid cols={1} spacing={6}>
            <OpRow name="Invite" desc="Founder-only. Creates a placeholder user with a pre-assigned role; NextAuth claims it on first sign-in." />
            <OpRow name="Role" desc="Founder-only. Promote, demote, or remove role. Audit-logged with a reason." />
            <OpRow name="QA tracking" desc={`Token-only testers surface automatically from the usageLog qaUserId marker without needing a ${'users'} row.`} />
            <OpRow name="Spend rollup" desc="Each operator row shows 30-day build count and COGS so QA/tester spend is visible at a glance." />
          </SimpleGrid>
        </Card>
      </SimpleGrid>

      <Group>
        <Select
          placeholder="Filter by role"
          data={[
            { value: '', label: 'All tracked roles' },
            ...ROLE_OPTIONS.map((r) => ({ value: r, label: r })),
          ]}
          value={role ?? ''}
          onChange={(v) => setRole(v && v !== '' ? v : null)}
          style={{ width: 200 }}
        />
        <Box style={{ flex: 1 }} />
        <Text size="xs" c="dimmed">
          30-day COGS across {rows?.length ?? 0} operators:{' '}
          <b>${(totalCostMd / 1_000_000).toFixed(2)}</b>
        </Text>
        <Button
          leftSection={<IconUserPlus size={14} />}
          size="xs"
          onClick={() => setInvite(true)}
          disabled={!externalId}
          title={!externalId ? 'Sign in with a founder role to invite' : undefined}
        >
          Invite
        </Button>
      </Group>

      <Box style={{ overflowX: 'auto' }}>
        <Table striped highlightOnHover withTableBorder style={{ minWidth: 900 }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Identifier</Table.Th>
              <Table.Th>Email</Table.Th>
              <Table.Th>Role</Table.Th>
              <Table.Th>30d builds</Table.Th>
              <Table.Th>30d cost</Table.Th>
              <Table.Th>Last active</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows === undefined && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed">
                    {externalId
                      ? 'Loading…'
                      : 'Sign in with an operator role to view the operator roster.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {rows && rows.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed">
                    No operators match this filter. QA testers using <code>QA_TOKEN</code> appear
                    here once they've submitted at least one build.
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {rows?.map((r) => (
              <Table.Tr key={r.externalId}>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {r.externalId}
                  </Text>
                  {r.source === 'qa-usage' && (
                    <Text size="10px" c="dimmed">
                      token-only (no account)
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="xs">{r.email ?? '—'}</Text>
                </Table.Td>
                <Table.Td>
                  <Badge size="xs" variant="light" color={roleColor(r.role)}>
                    {r.role}
                  </Badge>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {r.last30d.buildCount}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    ${(r.last30d.totalCostMicrodollars / 1_000_000).toFixed(2)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {r.last30d.lastActiveAt
                      ? new Date(r.last30d.lastActiveAt).toLocaleString()
                      : '—'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {r.source === 'user' ? (
                    <Button
                      size="xs"
                      variant="subtle"
                      leftSection={<IconShieldCheck size={12} />}
                      onClick={() => setAssign(r)}
                    >
                      Role
                    </Button>
                  ) : (
                    <Text size="xs" c="dimmed">
                      —
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Box>

      <InviteModal
        opened={invite}
        onClose={() => setInvite(false)}
        callerExternalId={externalId}
      />

      <AssignRoleModal row={assign} callerExternalId={externalId} onClose={() => setAssign(null)} />
    </Stack>
  );
}

function RoleRow({
  icon,
  name,
  desc,
}: {
  icon: React.ReactNode;
  name: string;
  desc: string;
}) {
  return (
    <Group gap={8} wrap="nowrap" align="flex-start">
      <Badge size="xs" variant="light" color="gray">
        {icon}
      </Badge>
      <Stack gap={0}>
        <Text size="xs" fw={600} ff="monospace">
          {name}
        </Text>
        <Text size="11px" c="dimmed">
          {desc}
        </Text>
      </Stack>
    </Group>
  );
}

function OpRow({ name, desc }: { name: string; desc: string }) {
  return (
    <Group gap={8} wrap="nowrap" align="flex-start">
      <Badge size="xs" variant="light" color="blue">
        {name}
      </Badge>
      <Text size="11px" c="dimmed">
        {desc}
      </Text>
    </Group>
  );
}

function InviteModal({
  opened,
  onClose,
  callerExternalId,
}: {
  opened: boolean;
  onClose: () => void;
  callerExternalId: string;
}) {
  const invite = useMutation(api.admin.admins.inviteWithRole);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<string>('staff');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!callerExternalId) return;
    setBusy(true);
    try {
      const res = await invite({
        callerExternalId,
        email: email.trim(),
        role,
        reason: reason.trim(),
      });
      notifications.show({
        color: 'teal',
        title: res.created ? 'Invited' : 'Role assigned',
        message: `${email} → ${role}`,
      });
      setEmail('');
      setReason('');
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Failed',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminDrawer opened={opened} onClose={onClose} title="Invite operator / tester">
      <Stack gap="sm">
        <TextInput
          label="Email"
          value={email}
          onChange={(e) => setEmail(e.currentTarget.value)}
        />
        <Select
          label="Role"
          value={role}
          onChange={(v) => setRole(v ?? 'staff')}
          data={ROLE_OPTIONS as any}
        />
        <TextInput
          label="Reason (audit-logged)"
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />
        <Group justify="flex-end">
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={submit}
            disabled={!callerExternalId || !email.trim() || !reason.trim()}
          >
            Send invite
          </Button>
        </Group>
      </Stack>
    </AdminDrawer>
  );
}

function AssignRoleModal({
  row,
  callerExternalId,
  onClose,
}: {
  row: Row | null;
  callerExternalId: string;
  onClose: () => void;
}) {
  const assign = useMutation(api.admin.admins.assignRole);
  const [role, setRole] = useState<string>(row?.role ?? 'staff');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!callerExternalId || !row) return;
    setBusy(true);
    try {
      await assign({
        callerExternalId,
        targetExternalId: row.externalId,
        role,
        reason: reason.trim(),
      });
      notifications.show({ color: 'teal', title: 'Updated', message: `${row.externalId} → ${role || 'none'}` });
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Failed',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminDrawer opened={row !== null} onClose={onClose} title={row ? `Change role: ${row.externalId}` : ''}>
      {row && (
        <Stack gap="sm">
          <Select
            label="New role"
            value={role}
            onChange={(v) => setRole(v ?? '')}
            data={[{ value: '', label: '(remove role)' }, ...ROLE_OPTIONS.map((r) => ({ value: r, label: r }))]}
          />
          <TextInput
            label="Reason (audit-logged)"
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="subtle" onClick={onClose}>
              Cancel
            </Button>
            <Button
              loading={busy}
              onClick={submit}
              disabled={!callerExternalId || !reason.trim()}
            >
              Apply
            </Button>
          </Group>
        </Stack>
      )}
    </AdminDrawer>
  );
}
