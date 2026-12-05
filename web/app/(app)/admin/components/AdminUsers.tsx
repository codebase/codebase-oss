'use client';

import { useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Badge,
  Box,
  Button,
  Card,
  Drawer,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { AdminDrawer } from './AdminDrawer';
import { notifications } from '@mantine/notifications';
import {
  IconAdjustmentsAlt,
  IconBan,
  IconCoins,
  IconPlayerPause,
  IconSearch,
  IconUsers,
  IconCash,
  IconUser,
  IconShieldLock,
} from '@tabler/icons-react';
import { AdminStatCard as StatCard } from './AdminStatCard';

type Row = {
  _id: string;
  externalId: string;
  email: string | null;
  name: string | null;
  role: string | null;
  planId: string | null;
  creditsRemaining: number | null;
  createdAt: number;
};

type Action = 'grant' | 'plan' | 'suspend' | 'ban' | 'notes' | 'flag' | null;

export function AdminUsers() {
  const externalId = useAdminCallerId();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [q, setQ] = useState('');
  const [planFilter, setPlanFilter] = useState<string | null>(null);
  const [openUser, setOpenUserState] = useState<string | null>(
    searchParams?.get('u') ?? null,
  );
  const [action, setAction] = useState<Action>(null);

  // Reflect drawer state in the URL so deep links (?u=<externalId>) survive
  // a refresh and the at-risk / error-cluster panels can navigate here.
  const setOpenUser = (next: string | null) => {
    setOpenUserState(next);
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    if (next) params.set('u', next);
    else params.delete('u');
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname);
  };

  // If the URL changes externally (e.g. an in-app link), open the named user.
  useEffect(() => {
    const param = searchParams?.get('u') ?? null;
    if (param !== openUser) setOpenUserState(param);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const rows = useQuery(
    api.admin.users.search,
    externalId ? { callerExternalId: externalId, q, planId: planFilter ?? undefined } : 'skip',
  ) as Row[] | undefined;

  const summary = useQuery(
    api.admin.users.summary,
    externalId ? { callerExternalId: externalId } : 'skip',
  ) as
    | {
        total: number;
        paid: number;
        free: number;
        suspended: number;
        banned: number;
        byPlan: Record<string, number>;
      }
    | undefined;

  const detail = useQuery(
    api.admin.users.detail,
    openUser && externalId
      ? { callerExternalId: externalId, externalId: openUser, usageLimit: 25 }
      : 'skip',
  );

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Operations · Users</Title>
        <Text size="sm" c="dimmed">
          Search accounts, adjust credits, change plans, suspend or ban. All mutations are audit-logged.
        </Text>
      </div>

      <SimpleGrid cols={{ base: 2, md: 5 }} spacing="sm">
        <StatCard icon={<IconUsers size={14} />} label="Total" value={summary?.total} signedIn={!!externalId} tone="blue" />
        <StatCard icon={<IconCash size={14} />} label="Paid" value={summary?.paid} signedIn={!!externalId} tone="teal" />
        <StatCard icon={<IconUser size={14} />} label="Free" value={summary?.free} signedIn={!!externalId} tone="gray" />
        <StatCard icon={<IconPlayerPause size={14} />} label="Suspended" value={summary?.suspended} signedIn={!!externalId} tone="orange" />
        <StatCard icon={<IconShieldLock size={14} />} label="Banned" value={summary?.banned} signedIn={!!externalId} tone="red" />
      </SimpleGrid>

      <Card padding="md" style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)' }}>
        <Title order={6} mb={6}>
          Plan distribution
        </Title>
        <SimpleGrid cols={{ base: 2, md: 6 }} spacing="xs">
          {['free', 'starter', 'builder', 'pro', 'teams', 'enterprise'].map((plan) => (
            <Group key={plan} justify="space-between" gap={4}>
              <Badge size="xs" variant="light">
                {plan}
              </Badge>
              <Text size="sm" fw={600} ff="monospace">
                {externalId ? (summary?.byPlan[plan] ?? 0).toLocaleString() : '—'}
              </Text>
            </Group>
          ))}
        </SimpleGrid>
      </Card>

      <Group gap="sm">
        <TextInput
          placeholder="Search by email, name, or id…"
          leftSection={<IconSearch size={14} />}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          style={{ minWidth: 280 }}
        />
        <Select
          placeholder="Filter by plan"
          data={[
            { value: '', label: 'Any plan' },
            { value: 'free', label: 'Free' },
            { value: 'starter', label: 'Indie' },
            { value: 'builder', label: 'Builder' },
            { value: 'pro', label: 'Pro' },
          ]}
          value={planFilter ?? ''}
          onChange={(v) => setPlanFilter(v && v !== '' ? v : null)}
          clearable
          style={{ width: 180 }}
        />
      </Group>

      <Box style={{ overflowX: 'auto' }}>
        <Table striped highlightOnHover withTableBorder style={{ minWidth: 900 }}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Email</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>Plan</Table.Th>
              <Table.Th>Credits</Table.Th>
              <Table.Th>Role</Table.Th>
              <Table.Th>Signed up</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows === undefined && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed">
                    {externalId ? 'Loading…' : 'Sign in with an operator role to search users.'}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            {rows && rows.length === 0 && (
              <Table.Tr>
                <Table.Td colSpan={7}>
                  <Text c="dimmed">No matches.</Text>
                </Table.Td>
              </Table.Tr>
            )}
            {rows?.map((r) => (
              <Table.Tr key={r._id}>
                <Table.Td>
                  <Text size="sm" ff="monospace">
                    {r.email ?? r.externalId}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="sm">{r.name ?? '—'}</Text>
                </Table.Td>
                <Table.Td>
                  {r.planId ? (
                    <Badge size="xs" variant="light">
                      {r.planId}
                    </Badge>
                  ) : (
                    '—'
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace">
                    {r.creditsRemaining?.toLocaleString() ?? '—'}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {r.role ? (
                    <Badge size="xs" variant="light" color="orange">
                      {r.role}
                    </Badge>
                  ) : (
                    '—'
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {new Date(r.createdAt).toLocaleDateString()}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Button size="xs" variant="subtle" onClick={() => setOpenUser(r.externalId)}>
                    Open
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Box>

      <Drawer
        opened={!!openUser}
        onClose={() => {
          setOpenUser(null);
          setAction(null);
        }}
        position="right"
        size="lg"
        title={detail?.user?.email ?? openUser ?? 'User detail'}
      >
        {detail === undefined && <Text c="dimmed">Loading…</Text>}
        {detail === null && <Text c="dimmed">User not found.</Text>}
        {detail && (
          <UserDetail
            detail={detail}
            callerExternalId={externalId}
            onAction={setAction}
          />
        )}
      </Drawer>

      <ActionModal
        action={action}
        externalId={openUser}
        callerExternalId={externalId}
        onClose={() => setAction(null)}
      />
    </Stack>
  );
}

function UserDetail({
  detail,
  callerExternalId,
  onAction,
}: {
  detail: any;
  callerExternalId: string;
  onAction: (a: Action) => void;
}) {
  const u = detail.user;
  const c = detail.credits;
  const r = detail.rateState;
  const projects = useQuery(
    api.admin.userProjects.list,
    callerExternalId && u?.externalId
      ? { callerExternalId, externalId: u.externalId, limit: 25 }
      : 'skip',
  ) as
    | {
        totals: { projects: number; ready: number; building: number; failing: number };
        rows: Array<{
          projectId: string;
          uuid: string;
          name: string;
          type: string;
          status: string;
          previewStatus: string | null;
          buildCount: number;
          fileCount: number;
          updatedAt: number;
          lastError: { reason: string; hint: string } | null;
        }>;
      }
    | undefined;
  const activity = useQuery(
    api.admin.users.activity,
    callerExternalId && u?.externalId
      ? { callerExternalId, externalId: u.externalId, limit: 30 }
      : 'skip',
  ) as
    | {
        rows: Array<{
          _id: string;
          action: string;
          actor: string;
          actorEmail: string | null;
          reason: string;
          before: any;
          after: any;
          at: number;
        }>;
      }
    | undefined;
  const blockers = useQuery(
    api.admin.userProjects.blockers,
    callerExternalId && u?.externalId
      ? { callerExternalId, externalId: u.externalId }
      : 'skip',
  ) as
    | {
        activeProjectFailures: Array<{
          projectId: string;
          name: string;
          reason: string;
          hint: string;
          buildLogTail: string | null;
        }>;
        recentFailedBuilds24h: Array<{ timestamp: number; model: string; provider: string }>;
      }
    | undefined;
  return (
    <Stack gap="md">
      <Stack gap={4}>
        <Text size="xs" c="dimmed">
          {u.externalId}
        </Text>
        <Text size="sm">
          Role: <b>{u.role ?? 'user'}</b> · Plan: <b>{c?.planId ?? '—'}</b>
        </Text>
        <Text size="sm">
          Plan credits: <b>{c?.creditsRemaining?.toLocaleString() ?? '—'}</b> · Purchased:{' '}
          <b>{c?.purchasedCredits?.toLocaleString() ?? '0'}</b>
        </Text>
        {r?.suspendedUntil && r.suspendedUntil > Date.now() && (
          <Badge color="orange" variant="light">
            suspended until {new Date(r.suspendedUntil).toLocaleString()}
          </Badge>
        )}
        {r?.bannedAt && (
          <Badge color="red" variant="light">
            banned {new Date(r.bannedAt).toLocaleString()}
          </Badge>
        )}
      </Stack>

      <Group gap="xs" wrap="wrap">
        <Button size="xs" leftSection={<IconCoins size={12} />} onClick={() => onAction('grant')}>
          Grant credits
        </Button>
        <Button size="xs" variant="light" leftSection={<IconAdjustmentsAlt size={12} />} onClick={() => onAction('plan')}>
          Change plan
        </Button>
        <Button size="xs" variant="light" color="orange" leftSection={<IconPlayerPause size={12} />} onClick={() => onAction('suspend')}>
          Suspend
        </Button>
        <Button size="xs" variant="light" color="red" leftSection={<IconBan size={12} />} onClick={() => onAction('ban')}>
          Ban
        </Button>
        <Button size="xs" variant="subtle" onClick={() => onAction('notes')}>
          Notes
        </Button>
        <Button size="xs" variant="subtle" color="orange" onClick={() => onAction('flag')}>
          Flag
        </Button>
      </Group>

      <Stack gap={4}>
        <Title order={5}>Projects</Title>
        {projects === undefined && <Text c="dimmed" size="xs">Loading…</Text>}
        {projects && projects.rows.length === 0 && (
          <Text c="dimmed" size="xs">No projects yet.</Text>
        )}
        {projects && projects.rows.length > 0 && (
          <>
            <Group gap="xs">
              <Badge size="xs" variant="light" color="blue">
                {projects.totals.projects} total
              </Badge>
              <Badge size="xs" variant="light" color="teal">
                {projects.totals.ready} ready
              </Badge>
              <Badge size="xs" variant="light" color="yellow">
                {projects.totals.building} building
              </Badge>
              <Badge
                size="xs"
                variant="light"
                color={projects.totals.failing > 0 ? 'red' : 'gray'}
              >
                {projects.totals.failing} failing
              </Badge>
            </Group>
            <Stack gap={4} mt={4}>
              {projects.rows.map((p) => (
                <Group key={p.projectId} justify="space-between" gap="xs" wrap="nowrap">
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Text size="xs" fw={600} truncate>
                      {p.name}
                    </Text>
                    <Text size="10px" c="dimmed" ff="monospace">
                      {p.type} · {p.buildCount} builds · updated{' '}
                      {new Date(p.updatedAt).toLocaleDateString()}
                    </Text>
                    {p.lastError && (
                      <Text size="10px" c="red.5" lineClamp={1}>
                        {p.lastError.reason}: {p.lastError.hint}
                      </Text>
                    )}
                  </Stack>
                  <Badge
                    size="xs"
                    variant="light"
                    color={
                      p.previewStatus === 'failed'
                        ? 'red'
                        : p.previewStatus === 'ready'
                          ? 'teal'
                          : p.previewStatus === 'building'
                            ? 'yellow'
                            : 'gray'
                    }
                  >
                    {p.previewStatus ?? p.status}
                  </Badge>
                </Group>
              ))}
            </Stack>
          </>
        )}
      </Stack>

      <Stack gap={4}>
        <Title order={5}>Active blockers</Title>
        {blockers === undefined && <Text c="dimmed" size="xs">Loading…</Text>}
        {blockers &&
          blockers.activeProjectFailures.length === 0 &&
          blockers.recentFailedBuilds24h.length === 0 && (
            <Text c="dimmed" size="xs">No active blockers.</Text>
          )}
        {blockers && blockers.activeProjectFailures.length > 0 && (
          <Stack gap={4}>
            {blockers.activeProjectFailures.map((b) => (
              <Box
                key={b.projectId}
                p={6}
                style={{
                  background: 'rgba(239,68,68,0.06)',
                  border: '1px solid rgba(239,68,68,0.25)',
                  borderRadius: 4,
                }}
              >
                <Text size="xs" fw={600}>
                  {b.name} — {b.reason}
                </Text>
                <Text size="10px" c="dimmed">
                  {b.hint}
                </Text>
                {b.buildLogTail && (
                  <Text
                    size="10px"
                    ff="monospace"
                    c="dimmed"
                    mt={2}
                    style={{ whiteSpace: 'pre-wrap', maxHeight: 80, overflow: 'auto' }}
                  >
                    {b.buildLogTail}
                  </Text>
                )}
              </Box>
            ))}
          </Stack>
        )}
        {blockers && blockers.recentFailedBuilds24h.length > 0 && (
          <Stack gap={2} mt={4}>
            <Text size="10px" c="dimmed">
              Recent failed builds (last 24h)
            </Text>
            {blockers.recentFailedBuilds24h.slice(0, 8).map((f, i) => (
              <Text key={i} size="10px" ff="monospace" c="dimmed">
                {new Date(f.timestamp).toLocaleString()} · {f.model}
              </Text>
            ))}
          </Stack>
        )}
      </Stack>

      <Stack gap={4}>
        <Title order={5}>Recent usage</Title>
        {detail.usage.length === 0 && <Text c="dimmed" size="xs">No usage rows.</Text>}
        {detail.usage.map((row: any) => (
          <Group key={row._id} justify="space-between" gap="xs">
            <Text size="xs" ff="monospace">
              {new Date(row.timestamp).toLocaleString()} · {row.model}
            </Text>
            <Text size="xs" c="dimmed">
              {row.inputTokens + row.outputTokens} tok · ${(row.costMicrodollars / 1_000_000).toFixed(4)} · {row.creditsCharged}c
            </Text>
          </Group>
        ))}
      </Stack>

      <Stack gap={4}>
        <Title order={5}>Flags</Title>
        {detail.flags.length === 0 && <Text c="dimmed" size="xs">No flags.</Text>}
        {detail.flags.map((f: any) => (
          <Group key={f._id} justify="space-between">
            <Text size="xs">
              {f.source} · {f.severity}: {f.summary}
            </Text>
            <Badge size="xs" variant="light">
              {f.status}
            </Badge>
          </Group>
        ))}
      </Stack>

      <Stack gap={4}>
        <Title order={5}>Activity</Title>
        {activity === undefined && <Text c="dimmed" size="xs">Loading…</Text>}
        {activity && activity.rows.length === 0 && (
          <Text c="dimmed" size="xs">No admin actions on this account yet.</Text>
        )}
        {activity && activity.rows.length > 0 && (
          <Stack gap={4}>
            {activity.rows.map((e) => {
              const tone =
                e.action === 'user.ban'
                  ? 'red'
                  : e.action === 'user.suspend'
                    ? 'orange'
                    : e.action.includes('refund')
                      ? 'pink'
                      : e.action.includes('grant')
                        ? 'teal'
                        : 'blue';
              return (
                <Group key={e._id} justify="space-between" gap="xs" wrap="nowrap">
                  <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                    <Group gap={6} wrap="nowrap">
                      <Badge size="xs" variant="light" color={tone}>
                        {e.action}
                      </Badge>
                      <Text size="10px" c="dimmed" ff="monospace">
                        {e.actorEmail ?? e.actor}
                      </Text>
                    </Group>
                    {e.reason && (
                      <Text size="10px" c="dimmed" lineClamp={2}>
                        {e.reason}
                      </Text>
                    )}
                  </Stack>
                  <Text size="10px" c="dimmed" ff="monospace" style={{ flexShrink: 0 }}>
                    {new Date(e.at).toLocaleString()}
                  </Text>
                </Group>
              );
            })}
          </Stack>
        )}
      </Stack>
    </Stack>
  );
}

function ActionModal({
  action,
  externalId,
  callerExternalId,
  onClose,
}: {
  action: Action;
  externalId: string | null;
  callerExternalId: string;
  onClose: () => void;
}) {
  const grantCredits = useMutation(api.admin.users.grantCredits);
  const changePlan = useMutation(api.admin.users.changePlan);
  const suspend = useMutation(api.admin.users.suspend);
  const ban = useMutation(api.admin.users.ban);
  const setNotes = useMutation(api.admin.users.setNotes);
  const manualFlag = useMutation(api.admin.abuse.manualFlag);

  const [amount, setAmount] = useState<number | string>(0);
  const [planId, setPlanId] = useState<string | null>('starter');
  const [resetPeriod, setResetPeriod] = useState(false);
  const [hours, setHours] = useState<number | string>(24);
  const [reason, setReason] = useState('');
  const [notes, setNotes_] = useState('');
  const [severity, setSeverity] = useState<string | null>('warn');
  const [summary, setSummary] = useState('');
  const [saving, setSaving] = useState(false);

  const title = useMemo(() => {
    switch (action) {
      case 'grant':
        return 'Grant credits';
      case 'plan':
        return 'Change plan';
      case 'suspend':
        return 'Suspend account';
      case 'ban':
        return 'Ban account';
      case 'notes':
        return 'Admin notes';
      case 'flag':
        return 'Manual flag';
      default:
        return '';
    }
  }, [action]);

  const reset = () => {
    setAmount(0);
    setHours(24);
    setReason('');
    setNotes_('');
    setSummary('');
    setResetPeriod(false);
  };

  const run = async () => {
    if (!externalId) return;
    setSaving(true);
    try {
      if (action === 'grant') {
        await grantCredits({
          callerExternalId,
          externalId,
          amount: Number(amount),
          reason: reason.trim(),
        });
      } else if (action === 'plan') {
        await changePlan({
          callerExternalId,
          externalId,
          newPlanId: planId ?? 'starter',
          resetPeriod,
          reason: reason.trim(),
        });
      } else if (action === 'suspend') {
        await suspend({
          callerExternalId,
          externalId,
          untilMs: Date.now() + Number(hours) * 3_600_000,
          reason: reason.trim(),
        });
      } else if (action === 'ban') {
        await ban({ callerExternalId, externalId, reason: reason.trim() });
      } else if (action === 'notes') {
        await setNotes({ callerExternalId, externalId, notes });
      } else if (action === 'flag') {
        await manualFlag({
          callerExternalId,
          externalId,
          severity: severity ?? 'warn',
          summary: summary.trim(),
        });
      }
      notifications.show({ color: 'teal', title: 'Done', message: title });
      reset();
      onClose();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Failed',
        message: err instanceof Error ? err.message : 'unknown error',
      });
    } finally {
      setSaving(false);
    }
  };

  const canSave = (() => {
    if (!externalId) return false;
    if (action === 'notes') return true;
    if (action === 'flag') return !!summary.trim();
    return !!reason.trim();
  })();

  return (
    <AdminDrawer opened={action !== null} onClose={onClose} title={title} size="md">
      <Stack gap="sm">
        {action === 'grant' && (
          <NumberInput
            label="Credits (positive to grant, negative to deduct)"
            value={amount}
            onChange={setAmount}
            allowNegative
            min={-1_000_000}
            max={1_000_000}
          />
        )}
        {action === 'plan' && (
          <>
            <Select
              label="New plan"
              value={planId}
              onChange={setPlanId}
              data={['free', 'starter', 'builder', 'pro']}
            />
            <Group>
              <input
                id="resetPeriod"
                type="checkbox"
                checked={resetPeriod}
                onChange={(e) => setResetPeriod(e.currentTarget.checked)}
              />
              <label htmlFor="resetPeriod" style={{ fontSize: 13 }}>
                Reset period (new bucket + 30-day window)
              </label>
            </Group>
          </>
        )}
        {action === 'suspend' && (
          <NumberInput
            label="Hours"
            value={hours}
            onChange={setHours}
            min={1}
            max={24 * 90}
          />
        )}
        {action === 'notes' && (
          <Textarea
            label="Admin notes (visible only to admins)"
            value={notes}
            onChange={(e) => setNotes_(e.currentTarget.value)}
            minRows={4}
          />
        )}
        {action === 'flag' && (
          <>
            <Select
              label="Severity"
              value={severity}
              onChange={setSeverity}
              data={['info', 'warn', 'critical']}
            />
            <Textarea
              label="Summary"
              value={summary}
              onChange={(e) => setSummary(e.currentTarget.value)}
              minRows={3}
            />
          </>
        )}
        {action !== 'notes' && action !== 'flag' && (
          <TextInput
            label="Reason (audit-logged)"
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
            required
          />
        )}
        <Group justify="flex-end">
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving} disabled={!canSave} onClick={run}>
            Apply
          </Button>
        </Group>
      </Stack>
    </AdminDrawer>
  );
}
