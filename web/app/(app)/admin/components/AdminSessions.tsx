'use client';

import { useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { useQuery } from 'convex/react';
import { useAdminCallerId } from '@/lib/hooks/useAdminCallerId';
import { api } from '@/convex/_generated/api';
import {
  Alert,
  Anchor,
  Code,
  Group,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { IconEye, IconSearch } from '@tabler/icons-react';
import { textInputStyles } from '../_theme/formStyles';
import {
  OpsBadge,
  OpsCard,
  OpsOwner,
  OpsGate,
  OpsHeader,
  OpsStat,
  OpsStatStrip,
  OpsTable,
  fmtAge,
  searchEmptyMessage,
} from './AdminOps';
import { sessionVerdict, stageLabel } from './AdminSessions.helpers';
import { SessionDrawer } from '../sessions/_components/SessionDrawer';
import { useAdminParam, useAdminViewState } from './useAdminViewState';

const OUTCOMES = ['all', 'completed', 'incomplete'] as const;

type Row = {
  sessionId: string;
  userId: string;
  email: string | null;
  projectId: string;
  model: string;
  provider: string;
  state: string;
  projectType: string;
  buildCount: number;
  buildStage: number | null;
  buildCompleted: boolean;
  published: boolean;
  questionCount: number;
  lastActivity: number;
  promptExcerpt: string;
};

type Outcome = 'all' | 'completed' | 'incomplete';

export function AdminSessions() {
  const externalId = useAdminCallerId();
  const [outcome, setOutcome] = useAdminParam('outcome', 'all', OUTCOMES);
  // The search term is the most shareable part of a triage view, so it rides
  // in the URL too — ?q=stripe-checkout-bug is the whole point.
  const { get, set } = useAdminViewState();
  const search = get('q', '');
  const setSearch = (next: string) => set('q', next, { defaultValue: '' });
  const [open, setOpen] = useState<string | null>(null);

  const [debouncedSearch] = useDebouncedValue(search.trim(), 250);

  const data = useQuery(
    api.admin.sessions.recent,
    externalId
      ? {
          callerExternalId: externalId,
          outcome,
          ...(debouncedSearch ? { search: debouncedSearch } : {}),
        }
      : 'skip',
  ) as
    | {
        stats: { running: number; waiting: number; completed: number; stalled: number };
        rows: Row[];
        truncated: boolean;
        searched: boolean;
        searchScanned: number;
        searchBound: number;
      }
    | undefined;

  // Convex matches against the full prompt, not the 140-char excerpt the list
  // renders, so searching for a phrase further into the prompt still finds it.
  const rows = data?.rows ?? [];

  return (
    <Stack gap="md">
      <OpsHeader
        title="Sessions"
        description="Per-session build inspector. Build Success answers how builds are doing in aggregate; this answers why one specific build failed."
        right={
          <Group gap="sm" wrap="nowrap">
            <TextInput
              size="xs"
              w={240}
              placeholder="Session, project, owner, model, prompt"
              leftSection={<IconSearch size={13} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              styles={textInputStyles}
            />
            <SegmentedControl
              size="xs"
              value={outcome}
              onChange={(v) => setOutcome(v as Outcome)}
              data={[
                { label: 'All', value: 'all' },
                { label: 'Completed', value: 'completed' },
                { label: 'Incomplete', value: 'incomplete' },
              ]}
            />
          </Group>
        }
      />

      <OpsGate signedIn={!!externalId} loading={!!externalId && data === undefined} />

      <Alert color="yellow" variant="light" icon={<IconEye size={18} />}>
        <Text size="sm">
          This page reads customer prompts and generated content. Opening a session writes a{' '}
          <Code>session.inspect</Code> row to the audit log naming you and the account you looked
          at — read access to customer content is itself an auditable event.
        </Text>
      </Alert>

      {data && (
        <OpsStatStrip cols={4}>
          <OpsStat label="Running" value={data.stats.running} tone="info" />
          <OpsStat
            label="Awaiting user"
            value={data.stats.waiting}
            tone={data.stats.waiting > 0 ? 'warning' : 'neutral'}
          />
          <OpsStat label="Completed" value={data.stats.completed} tone="positive" />
          <OpsStat
            label="Running, not complete"
            value={data.stats.stalled}
            tone={data.stats.stalled > 0 ? 'warning' : 'positive'}
            sublabel="in-flight or wedged"
          />
        </OpsStatStrip>
      )}

      <OpsCard
        title="Recent sessions"
        subtitle={
          data?.searched
            ? `Searched the ${data.searchScanned.toLocaleString()} most recent sessions. A session still marked running with over an hour of silence is flagged stalled.`
            : "Newest activity first. A session still marked running with over an hour of silence is flagged stalled — it looks alive and isn't."
        }
      >
        <OpsTable
          loading={!!externalId && data === undefined}
          truncated={data?.truncated && !data.searched}
          empty={
            data?.searched
              ? searchEmptyMessage({
                  noun: 'sessions',
                  term: debouncedSearch,
                  scanned: data.searchScanned,
                  bound: data.searchBound,
                })
              : 'No sessions recorded.'
          }
          head={
            <Table.Tr>
              <Table.Th>State</Table.Th>
              <Table.Th>Prompt</Table.Th>
              <Table.Th>Owner</Table.Th>
              <Table.Th>Model</Table.Th>
              <Table.Th>Builds</Table.Th>
              <Table.Th>Idle</Table.Th>
              <Table.Th />
            </Table.Tr>
          }
        >
          {rows.map((r) => {
            const verdict = sessionVerdict(r);
            return (
              <Table.Tr key={r.sessionId}>
                <Table.Td>
                  <OpsBadge tone={verdict.tone}>{verdict.label}</OpsBadge>
                  {r.published && (
                    <Text size="10px" c="green">
                      published
                    </Text>
                  )}
                </Table.Td>
                <Table.Td style={{ maxWidth: 340 }}>
                  <Text size="xs" lineClamp={2}>
                    {r.promptExcerpt}
                  </Text>
                  <Code style={{ fontSize: 9 }}>{r.sessionId}</Code>
                </Table.Td>
                <Table.Td>
                  <OpsOwner externalId={r.userId} email={r.email} />
                </Table.Td>
                <Table.Td>
                  <Text size="xs">{r.model}</Text>
                  <Text size="10px" c="dimmed">
                    {r.provider} · {r.projectType}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" fw={600}>
                    {r.buildCount}
                  </Text>
                  <Text size="10px" c="dimmed">
                    {stageLabel(r.buildStage)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed">
                    {fmtAge(r.lastActivity)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Anchor
                    component="button"
                    type="button"
                    size="xs"
                    onClick={() => setOpen(r.sessionId)}
                  >
                    Inspect
                  </Anchor>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </OpsTable>
      </OpsCard>

      <SessionDrawer sessionId={open} externalId={externalId} onClose={() => setOpen(null)} />
    </Stack>
  );
}
