'use client';

import { useCallback, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Loader,
  NumberInput,
  SegmentedControl,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { IconRocket, IconLock, IconWorld, IconTicket } from '@tabler/icons-react';
import { useMutation, useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import { WaitlistCard } from '../launch/_components/WaitlistCard';

function ago(ts: number): string {
  const secs = Math.floor((Date.now() - ts) / 1000);
  if (secs < 60) return 'just now';
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function AdminLaunchConfig() {
  const externalId = useAdminCallerId();

  const settings = useQuery(
    api.admin.invites.getSettings,
    externalId ? { callerExternalId: externalId } : 'skip',
  );
  const stats = useQuery(
    api.admin.invites.stats,
    externalId ? { callerExternalId: externalId } : 'skip',
  );
  const codes = useQuery(
    api.admin.invites.listCodes,
    externalId ? { callerExternalId: externalId, limit: 100 } : 'skip',
  );

  const setLaunchMode = useMutation(api.admin.invites.setLaunchMode);
  const setInvitesPerUser = useMutation(api.admin.invites.setInvitesPerUser);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invitesCount, setInvitesCount] = useState<number | ''>('');

  const handleModeToggle = useCallback(async (value: string) => {
    if (!externalId) return;
    setSaving(true);
    setError(null);
    try {
      await setLaunchMode({
        callerExternalId: externalId,
        launchMode: value,
        reason: `Admin toggled launch mode to ${value}`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setSaving(false);
    }
  }, [externalId, setLaunchMode]);

  const handleInvitesPerUser = useCallback(async () => {
    if (!externalId || invitesCount === '' || invitesCount < 1) return;
    setSaving(true);
    setError(null);
    try {
      await setInvitesPerUser({
        callerExternalId: externalId,
        invitesPerUser: invitesCount,
        reason: `Admin changed invites per user to ${invitesCount}`,
      });
      setInvitesCount('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed');
    } finally {
      setSaving(false);
    }
  }, [externalId, invitesCount, setInvitesPerUser]);

  if (!settings) {
    return (
      <Card withBorder radius="md">
        <Group gap="sm"><Loader size={16} /><Text size="sm" c="dimmed">Loading launch config...</Text></Group>
      </Card>
    );
  }

  const isInviteOnly = settings.launchMode === 'invite-only';

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Group gap="xs">
          <IconRocket size={20} />
          <Title order={3}>Launch Config</Title>
        </Group>
        <Badge size="lg" color={isInviteOnly ? 'yellow' : 'teal'} variant="light" leftSection={isInviteOnly ? <IconLock size={14} /> : <IconWorld size={14} />}>
          {isInviteOnly ? 'Invite-only' : 'Open registration'}
        </Badge>
      </Group>

      {error && <Alert color="red" variant="light">{error}</Alert>}

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder radius="md" padding="md">
          <Stack gap="sm">
            <Text size="sm" fw={600}>Registration mode</Text>
            <Text size="xs" c="dimmed">
              Invite-only requires new users to enter a valid invite code before signing up. Open allows anyone.
            </Text>
            <SegmentedControl
              value={settings.launchMode}
              onChange={handleModeToggle}
              disabled={saving}
              data={[
                { label: 'Invite-only', value: 'invite-only' },
                { label: 'Open', value: 'open' },
              ]}
            />
            {settings.updatedAt && (
              <Text size="xs" c="dimmed">
                Last changed: {ago(settings.updatedAt)} by {settings.updatedBy || 'system'}
              </Text>
            )}
          </Stack>
        </Card>

        <Card withBorder radius="md" padding="md">
          <Stack gap="sm">
            <Text size="sm" fw={600}>Invites per user</Text>
            <Text size="xs" c="dimmed">
              How many invite codes each new user receives. Current: {settings.invitesPerUser}
            </Text>
            <Group gap="xs">
              <NumberInput
                value={invitesCount}
                onChange={(v) => setInvitesCount(typeof v === 'number' ? v : '')}
                min={1}
                max={50}
                size="xs"
                placeholder={String(settings.invitesPerUser)}
                style={{ flex: 1 }}
              />
              <Button size="xs" onClick={handleInvitesPerUser} loading={saving} disabled={invitesCount === '' || invitesCount < 1}>
                Update
              </Button>
            </Group>
          </Stack>
        </Card>
      </SimpleGrid>

      {stats && (
        <SimpleGrid cols={{ base: 3 }}>
          <Card withBorder radius="sm" padding="sm">
            <Text size="xs" c="dimmed">Total codes</Text>
            <Text size="lg" fw={700}>{stats.total}</Text>
          </Card>
          <Card withBorder radius="sm" padding="sm">
            <Text size="xs" c="dimmed">Used</Text>
            <Text size="lg" fw={700} c="teal">{stats.used}</Text>
          </Card>
          <Card withBorder radius="sm" padding="sm">
            <Text size="xs" c="dimmed">Available</Text>
            <Text size="lg" fw={700}>{stats.available}</Text>
          </Card>
        </SimpleGrid>
      )}

      <Card withBorder radius="md" padding="md">
        <Stack gap="sm">
          <Group gap="xs">
            <IconTicket size={16} />
            <Text size="sm" fw={600}>Recent invite codes</Text>
          </Group>
          {!codes ? (
            <Loader size={14} />
          ) : codes.length === 0 ? (
            <Text size="sm" c="dimmed">No codes generated yet.</Text>
          ) : (
            <Box style={{ overflowX: 'auto' }}>
              <Table striped highlightOnHover withTableBorder>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Code</Table.Th>
                    <Table.Th>Created by</Table.Th>
                    <Table.Th>Used by</Table.Th>
                    <Table.Th>Created</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {codes.map((c) => (
                    <Table.Tr key={c.id}>
                      <Table.Td>
                        <Text size="xs" ff="monospace" fw={500}>{c.code}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{c.createdBy?.email || c.createdBy?.name || '—'}</Text>
                      </Table.Td>
                      <Table.Td>
                        {c.usedBy ? (
                          <Group gap={4}>
                            <Text size="xs">{c.usedBy.email || c.usedBy.name}</Text>
                            <Badge size="xs" color="teal">used</Badge>
                          </Group>
                        ) : (
                          <Badge size="xs" color="gray" variant="light">available</Badge>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">{ago(c.createdAt)}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Box>
          )}
        </Stack>
      </Card>

      <WaitlistCard externalId={externalId} />
    </Stack>
  );
}
