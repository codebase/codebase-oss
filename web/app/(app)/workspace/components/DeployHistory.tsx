'use client';

/**
 * DeployHistory — per-project deploy list for Q-8.
 *
 * Consumes the authenticated `listMyDeployments` query (no tokens exposed).
 * Rendered inside DeployModal's configure phase so a returning user sees
 * their previous attempts before kicking off a new one. Kept intentionally
 * small so another surface can reuse it.
 *
 * Codebase-hosted rows show which deploy the site serves ("Live") and can
 * roll the site back to any other finished one after a confirmation.
 */
import { useCallback, useMemo, useState } from 'react';
import { Stack, Group, Text, Badge, Anchor, Button, Popover } from '@mantine/core';
import { IconExternalLink } from '@tabler/icons-react';
import { useConvexAuth, useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { getBackendAuthToken } from '@/lib/backendAuth';
import { getBackendHttpBase } from '../utils';

type Provider = 'vercel' | 'netlify' | 'codebase';
type Status = 'pending' | 'building' | 'ready' | 'error';

export interface DeployHistoryProps {
  projectId: string;
  limit?: number;
  filterProvider?: Provider;
}

const STATUS_COLOR: Record<Status, string> = {
  pending: 'gray',
  building: 'blue',
  ready: 'teal',
  error: 'red',
};

function timeAgo(ms: number): string {
  const delta = Math.max(0, Date.now() - ms);
  const s = Math.floor(delta / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function RollbackAction({ deployId }: { deployId: string }) {
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rollBack = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const token = await getBackendAuthToken();
      const res = await fetch(
        `${getBackendHttpBase()}/api/deploy/codebase/deploys/${encodeURIComponent(deployId)}/rollback`,
        {
          method: 'POST',
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || `Rollback failed (${res.status})`);
        return;
      }
      // The history query is live: the new rollback row and Live badge arrive
      // through Convex.
      setOpened(false);
    } catch {
      setError('Rollback failed. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }, [deployId]);

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-end" withArrow trapFocus>
      <Popover.Target>
        <Button size="compact-xs" variant="subtle" onClick={() => setOpened((o) => !o)}>
          Roll back to this
        </Button>
      </Popover.Target>
      <Popover.Dropdown maw={260}>
        <Stack gap={6}>
          <Text size="xs">Serve this deploy on your site again? The current version stays in history.</Text>
          {error ? <Text size="xs" c="red">{error}</Text> : null}
          <Group gap={6} justify="flex-end">
            <Button size="compact-xs" variant="default" onClick={() => setOpened(false)} disabled={busy}>
              Cancel
            </Button>
            <Button size="compact-xs" color="orange" onClick={rollBack} loading={busy}>
              Roll back
            </Button>
          </Group>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

export function DeployHistory({ projectId, limit = 5, filterProvider }: DeployHistoryProps) {
  const { isAuthenticated } = useConvexAuth();
  const rowsRaw = useQuery(
    api.deploy.listMyDeployments,
    projectId && isAuthenticated ? { projectId, limit } : 'skip',
  );

  const rows = useMemo(() => {
    if (!rowsRaw) return [];
    return filterProvider ? rowsRaw.filter((r) => r.provider === filterProvider) : rowsRaw;
  }, [rowsRaw, filterProvider]);

  if (rowsRaw === undefined) return null;
  if (rows.length === 0) {
    return (
      <Text size="xs" c="dimmed" data-testid="deploy-history-empty">
        No deployments yet.
      </Text>
    );
  }

  return (
    <Stack gap={6} data-testid="deploy-history">
      {rows.map((row) => (
        <Group key={row._id} justify="space-between" wrap="nowrap" gap="xs">
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <Badge size="xs" variant="light" color={STATUS_COLOR[row.status]}>
              {row.status}
            </Badge>
            {row.live ? <Badge size="xs" variant="filled" color="teal">Live</Badge> : null}
            <Text size="xs" c="dimmed" tt="capitalize">{row.provider}</Text>
            {row.url ? (
              <Anchor
                href={row.url}
                target="_blank"
                rel="noreferrer"
                size="xs"
                truncate="end"
                style={{ minWidth: 0 }}
              >
                <Group gap={3} wrap="nowrap">
                  <IconExternalLink size={11} />
                  <span>{row.url.replace(/^https?:\/\//, '')}</span>
                </Group>
              </Anchor>
            ) : row.status === 'error' ? (
              <Text size="xs" c="red" truncate="end">{row.error || 'failed'}</Text>
            ) : null}
          </Group>
          <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
            {row.provider === 'codebase' && row.status === 'ready' && !row.live ? (
              <RollbackAction deployId={row.deployId} />
            ) : null}
            <Text size="xs" c="dimmed">
              {timeAgo(row.completedAt ?? row.createdAt)}
            </Text>
          </Group>
        </Group>
      ))}
    </Stack>
  );
}
